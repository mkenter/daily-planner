# Secret scanning

Install pre-commit and Gitleaks 8.30.1, then run `pre-commit install` once per hooks directory. Linked worktrees may share a hooks directory. The maintained Gitleaks hook scans staged content with redacted output; the local path hook rejects credential paths, including force-added ignored files. Existing hooks should be integrated rather than overwritten.

CI runs the pinned official Gitleaks action with comments, summaries and artifacts disabled, and a full-history scan because the action scans only the event's commit range. The history scan also checks credential paths. The only repository-specific scanner exception is the static SecureStore preference name in `ChatGPTProof.tsx`. The workflow guards against accidental disclosure; a contributor able to rewrite it can bypass it. GitHub secret scanning and push protection provide additional safeguards. Rotate exposed credentials.
