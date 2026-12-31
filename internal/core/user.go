package core

import (
	"context"
	"errors"
	"strconv"
	"unicode/utf8"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
)

// UserService holds user administration with its authorization rules: who may
// read or mutate which account. Passwords reach it already decoded (the Subsonic
// "enc:" wire encoding is a presentation concern).
type UserService struct {
	users *persistence.UserRepo
	auth  *AuthService
	// forget is told about deleted users, to drop their data from external
	// services (immerle discover). Optional.
	forget UserForgetter
}

// UserForgetter drops a deleted user's data from an external service.
// Implemented by *discover.Scrobbler.
type UserForgetter interface {
	ForgetUser(ctx context.Context, userID string)
}

// WithForgetter plugs in what to notify when a user is deleted (nil is fine).
func (s *UserService) WithForgetter(f UserForgetter) *UserService {
	s.forget = f
	return s
}

// NewUserService wires the user administration application service.
func NewUserService(users *persistence.UserRepo, auth *AuthService) *UserService {
	return &UserService{users: users, auth: auth}
}

// UserUpdate carries the optional changes for UpdateUser; nil fields are left
// unchanged. AdminRaw/ScrobbleRaw are parsed as bools and applied only when
// present and valid (a malformed value leaves the field unchanged, matching the
// historical boolParam-with-current-default behavior). Password applies when
// non-empty.
type UserUpdate struct {
	Email       *string
	DisplayName *string
	AdminRaw    *string
	ScrobbleRaw *string
	Password    string
}

// GetUser returns a user by name. An empty name means the caller; a non-admin
// caller may only read themselves (ErrForbidden otherwise).
func (s *UserService) GetUser(ctx context.Context, caller models.User, username string) (models.User, error) {
	if username == "" {
		username = caller.Username
	}
	if username != caller.Username && !caller.IsAdmin {
		return models.User{}, ErrForbidden
	}
	return s.users.GetByUsername(ctx, username)
}

// ListUsers returns every user; admin only.
func (s *UserService) ListUsers(ctx context.Context, caller models.User) ([]models.User, error) {
	if !caller.IsAdmin {
		return nil, ErrForbidden
	}
	return s.users.List(ctx)
}

// ListPublicUsers returns every user for the member directory (any
// authenticated caller may browse it to find a profile) -- unlike ListUsers,
// not admin-gated. The caller is responsible for only exposing the
// non-sensitive fields (see the API's userSummaryView).
func (s *UserService) ListPublicUsers(ctx context.Context) ([]models.User, error) {
	return s.users.List(ctx)
}

// CreateUser creates an account; admin only. The caller validates that username
// and password are present.
func (s *UserService) CreateUser(ctx context.Context, caller models.User, username, password, email, displayName string, admin bool) error {
	if !caller.IsAdmin {
		return ErrForbidden
	}
	if err := validatePassword(password); err != nil {
		return err
	}
	_, err := s.auth.CreateUser(ctx, username, password, email, displayName, admin)
	return err
}

// UpdateUser applies metadata changes and, when set, a new password; admin only.
func (s *UserService) UpdateUser(ctx context.Context, caller models.User, username string, upd UserUpdate) error {
	if !caller.IsAdmin {
		return ErrForbidden
	}
	if upd.Password != "" {
		if err := validatePassword(upd.Password); err != nil {
			return err
		}
	}
	u, err := s.users.GetByUsername(ctx, username)
	if err != nil {
		return err
	}
	if upd.Email != nil {
		u.Email = *upd.Email
	}
	if upd.DisplayName != nil {
		u.DisplayName = NormalizeDisplayName(*upd.DisplayName)
	}
	if upd.AdminRaw != nil {
		if b, err := strconv.ParseBool(*upd.AdminRaw); err == nil {
			u.IsAdmin = b
		}
	}
	if upd.ScrobbleRaw != nil {
		if b, err := strconv.ParseBool(*upd.ScrobbleRaw); err == nil {
			u.ScrobbleEnabled = b
		}
	}
	if err := s.users.Update(ctx, u); err != nil {
		return err
	}
	if upd.Password != "" {
		if err := s.auth.SetPassword(ctx, u.ID, upd.Password); err != nil {
			return err
		}
	}
	return nil
}

// DeleteUser removes an account; admin only.
func (s *UserService) DeleteUser(ctx context.Context, caller models.User, username string) error {
	if !caller.IsAdmin {
		return ErrForbidden
	}
	u, err := s.users.GetByUsername(ctx, username)
	if err != nil {
		return err
	}
	if err := s.users.Delete(ctx, u.ID); err != nil {
		return err
	}
	if s.forget != nil {
		s.forget.ForgetUser(ctx, u.ID)
	}
	return nil
}

// ChangePassword sets a user's password. A non-admin caller may only change
// their own (ErrForbidden otherwise).
func (s *UserService) ChangePassword(ctx context.Context, caller models.User, username, password string) error {
	if username != caller.Username && !caller.IsAdmin {
		return ErrForbidden
	}
	if err := validatePassword(password); err != nil {
		return err
	}
	u, err := s.users.GetByUsername(ctx, username)
	if err != nil {
		return err
	}
	return s.auth.SetPassword(ctx, u.ID, password)
}

// ChangeOwnPassword sets the caller's password after checking the current one, so
// a stolen session is not enough to take over the account. Failed checks count
// towards the login limit (ErrTooManyAttempts).
func (s *UserService) ChangeOwnPassword(ctx context.Context, caller models.User, current, password, remoteIP string) error {
	if err := validatePassword(password); err != nil {
		return err
	}
	if current == "" {
		return errWrongCurrentPassword
	}
	_, err := s.auth.Authenticate(ctx, Credentials{Username: caller.Username, Password: current, RemoteIP: remoteIP})
	if errors.Is(err, ErrUnauthorized) {
		return errWrongCurrentPassword
	}
	if err != nil {
		return err
	}
	return s.auth.SetPassword(ctx, caller.ID, password)
}

var errWrongCurrentPassword = &ValidationError{Fields: []FieldError{{Field: "currentPassword", Message: "wrong current password"}}}

func validatePassword(password string) error {
	if utf8.RuneCountInString(password) < minPasswordLen {
		return &ValidationError{Fields: []FieldError{{Field: "password", Message: "must be at least 8 characters"}}}
	}
	return nil
}
