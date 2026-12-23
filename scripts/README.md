# Secret scanning

Install Gitleaks **8.30.1** from its official release, then run `./scripts/install-secret-hook.sh` once per hooks directory (including any separately configured worktree hooks directories). The installer respects Git's configured hooks path and refuses to overwrite an existing hook; if one exists, add `scripts/secret-scan.sh staged` to it instead. Git may share a hooks directory between worktrees; the installed hook locates the current worktree at runtime.

The hook scans staged changes and rejects force-added `.env` files (except `.env.example`), JKS files and keystores. Run `./scripts/secret-scan.sh history` to check credential paths in the current index and reachable commit history. CI runs the history scan on pull requests and main with a full checkout. Both scans fail if the pinned scanner is unavailable and redact findings. Do not bypass the hook to commit credentials; remove and rotate any exposed credential.

The sole repository-specific scanner exception is the exact static SecureStore preference name in `ChatGPTProof.tsx`, which is not a secret. Changes to exceptions require careful review.
