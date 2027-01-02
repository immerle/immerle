package immerle

import (
	"errors"
	"net/http"
	"time"

	"github.com/immerle/immerle/internal/api/httputil"
	"github.com/immerle/immerle/internal/core"
)

// pairingView is a new one-time QR login code. The code is shown only here.
type pairingView struct {
	ID        string    `json:"id"`
	Code      string    `json:"code"`
	Username  string    `json:"username"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// handleCreatePairing mints a one-time code that signs a phone in to the
// caller's account (QR login).
//
// @Summary      Create a QR login code
// @Description  Returns a one-time code, valid 3 minutes, that a phone redeems at POST /auth/pairings/redeem for its own device token. Show it as https://<server>/pair#user=<username>&code=<code>. At most two codes are pending per user: creating a third voids the oldest.
// @Tags         devices
// @Security     BearerAuth
// @Produce      json
// @Success      201  {object}  pairingView
// @Failure      401  {object}  errorResponse
// @Failure      500  {object}  errorResponse
// @Router       /auth/pairings [post]
func (h *Handler) handleCreatePairing(w http.ResponseWriter, r *http.Request) {
	user := userFrom(r.Context())
	p, err := h.Auth.CreatePairing(user)
	if err != nil {
		writeInternal(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeResource(w, http.StatusCreated, pairingView{ID: p.ID, Code: p.Code, Username: p.Username, ExpiresAt: p.ExpiresAt})
}

// pairingStatusView tells the device showing a QR code whether it was used.
type pairingStatusView struct {
	// Status is "pending" or "redeemed".
	Status string `json:"status" enums:"pending,redeemed"`
	// DeviceID is the new device's token id (revoke it with DELETE /tokens/{id}).
	DeviceID   string `json:"deviceId,omitempty" validate:"optional"`
	DeviceName string `json:"deviceName,omitempty" validate:"optional"`
}

// handlePairingStatus reports whether one of the caller's codes was redeemed.
//
// @Summary      Read a QR login code's status
// @Description  Pending or redeemed, with the new device once redeemed. 404 once the code expired, was replaced or voided, or belongs to someone else.
// @Tags         devices
// @Security     BearerAuth
// @Produce      json
// @Param        id  path  string  true  "Pairing id"
// @Success      200  {object}  pairingStatusView
// @Failure      401  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Router       /auth/pairings/{id} [get]
func (h *Handler) handlePairingStatus(w http.ResponseWriter, r *http.Request) {
	user := userFrom(r.Context())
	res, err := h.Auth.PairingStatus(pathParam(r, "id"), user.ID)
	if err != nil {
		writeLookupError(w, err, "pairing not found")
		return
	}
	view := pairingStatusView{Status: "pending"}
	if res.Redeemed {
		view = pairingStatusView{Status: "redeemed", DeviceID: res.DeviceID, DeviceName: res.DeviceName}
	}
	writeResource(w, http.StatusOK, view)
}

// redeemPairingRequest is the body for POST /auth/pairings/redeem.
type redeemPairingRequest struct {
	Code string `json:"code"`
	// Device is the new device's name, as listed in Connected devices.
	Device string `json:"device" validate:"optional"`
}

// redeemedPairingView is the new device's token: the only time it is shown.
type redeemedPairingView struct {
	Token string `json:"token"`
	// ID is the token id, to revoke it on sign-out.
	ID       string `json:"id"`
	Username string `json:"username"`
}

// handleRedeemPairing signs a new device in with a QR login code.
//
// @Summary      Redeem a QR login code
// @Description  Trades a one-time code from POST /auth/pairings for a device token of its owner (a personal access token marked as a device). The code is used up. A wrong, used or expired code gives 401 invalid_pairing_code.
// @Tags         devices
// @Accept       json
// @Produce      json
// @Param        body  body  redeemPairingRequest  true  "Code and device name"
// @Success      201  {object}  redeemedPairingView
// @Failure      400  {object}  errorResponse
// @Failure      401  {object}  errorResponse
// @Failure      500  {object}  errorResponse
// @Router       /auth/pairings/redeem [post]
func (h *Handler) handleRedeemPairing(w http.ResponseWriter, r *http.Request) {
	var req redeemPairingRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	secret, tok, user, err := h.Auth.RedeemPairing(r.Context(), req.Code, req.Device)
	if errors.Is(err, core.ErrUnauthorized) {
		h.Logger.Warn("pairing code refused", "remote", httputil.ClientIP(r))
		writeError(w, http.StatusUnauthorized, "invalid_pairing_code", "this code is not valid, ask for a new one")
		return
	}
	if err != nil {
		writeInternal(w, err)
		return
	}
	h.Logger.Info("device signed in with a pairing code", "user", user.Username, "device", tok.Name, "tokenId", tok.ID, "remote", httputil.ClientIP(r))
	writeResource(w, http.StatusCreated, redeemedPairingView{Token: secret, ID: tok.ID, Username: user.Username})
}
