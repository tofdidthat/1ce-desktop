# Audio queue

The queue accepts individual MP3/WAV files alongside existing FL Studio project
folders. Add audio with the multi-file picker or drop files on either queue.
Windows path spelling and canonical path prefixes are deduplicated.

Find Key processes ready audio sequentially, with progress, cancellation and
per-file errors. An explicit key in the trusted title suffix bypasses analysis.
MP3 is decoded locally into a temporary WAV, using up to its first 60 seconds.
The temporary is removed on normal completion, errors and cancellation; an abrupt
process termination can leave it behind. Key estimates require explicit review
before entering the name preview; analysis never renames files by itself.

Rename applies the reviewed audio name in its existing parent directory, retaining
the extension and audio bytes. It never overwrites a destination or renames the
parent folder. Each move is atomic; there is no durable queue journal across a
process crash between a move and persisting the new path. FLP export and delivery
remain separate and share the native operation lock with audio work.

Queue events carry a per-window source ID. A window ignores its own echoes, and
the main window does not republish an update received from a peer. This prevents
delayed pre-rename events from restoring obsolete paths.

Validation: Rust library suite (89 passed, 7 ignored), JavaScript suite (11 passed),
TypeScript/Vite build, and Windows QA with generated WAV/MP3 and a corrupt input.
No producer files or real FL Studio export were used in these checks.
