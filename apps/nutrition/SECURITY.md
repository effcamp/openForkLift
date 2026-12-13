# Security policy

openNutrition keeps a food diary, body weight and supplements, which is personal data. You run the server
(or the app keeps everything on the phone), so you hold that data. This file says which versions get fixes
and how to report a problem privately.

## Supported versions

Only the **latest version**: the newest commit on `main` for servers, and the newest app build for Android
and iPhone. There are no maintenance branches during the beta. A fix ships in the next version.

Updating a server:

```bash
git pull && docker compose up -d --build
```

## Reporting a vulnerability

Use GitHub's private vulnerability reporting:
<https://github.com/DuarteSantos8/openNutrition/security/advisories/new>. Only you and the maintainer see the
report, and it becomes the thread where the fix is discussed and, once released, published.

If you can't use GitHub, ask for an e-mail address on the [Discord](https://discord.gg/e62jY6fwVb) without
giving any details.

Please don't put a working exploit in a public issue or in the Discord if it can be used against other
people's servers. Something you can only trigger on your own box is fine as a normal issue.

Useful in a report: the version or commit, whether it is the server, the Android app or the iPhone app,
what sits in front of the server (reverse proxy, VPN), steps to reproduce, and what an attacker gets out of it.

This is a project maintained by one person. There is no bounty and no SLA; expect days rather than hours.

## What to set on a server

- Put it behind HTTPS and set `APP_URL=https://…` and `TRUST_PROXY=true`.
- Reachable from the internet: set `REGISTRATION_OPEN=false` and hand out invite codes.
- Never use `LOGIN_REQUIRED=false` on an address other people can reach. It turns sign-in off completely.
- Set `PRIVACY_OPERATOR` and `PRIVACY_CONTACT` before other people use your server.
- Back up the database ([docs/backup-restore.md](docs/backup-restore.md)).

More on how sign-in, sessions and data isolation work is in [docs/architecture.md](docs/architecture.md).
