package app

import (
	"fmt"
	"os"
)

// explainDataDir adds the likely fix to a startup error when the data directory
// is not writable. That is the usual cause with Docker: a host folder mounted on
// /data keeps its host owner, while the image runs as an unprivileged user, and
// SQLite only reports "unable to open database file".
func explainDataDir(dir string, err error) error {
	probe, probeErr := os.CreateTemp(dir, ".write-test-*")
	if probeErr == nil {
		_ = probe.Close()
		_ = os.Remove(probe.Name())
		return err
	}
	if !os.IsPermission(probeErr) {
		return err
	}
	uid, gid := os.Getuid(), os.Getgid()
	return fmt.Errorf("data directory %q is not writable by the user running Immerle (uid %d, gid %d); "+
		"with Docker, run \"chown -R %d:%d <folder>\" on the host folder mounted there: %w", dir, uid, gid, uid, gid, err)
}
