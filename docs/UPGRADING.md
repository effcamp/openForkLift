# Upgrading

One-time steps between releases. Anything not listed here upgrades with `docker compose pull`
and `docker compose up -d`.

## After 0.1.0: the compose project is `forklift`, not `opengym`

0.1.0's `apps/gym/docker-compose.yml` named the project `opengym`, so Docker made the containers
`opengym-*` and the database volume `opengym_pgdata`. From the next release it is `forklift`.
A stack that already sets its own project name (`docker compose -p …`, `COMPOSE_PROJECT_NAME` in
`.env`, or a UI such as a compose manager that passes one) is not affected: skip this.

Pick one, before running `up` with the new file:

**Keep the old name.** Add `COMPOSE_PROJECT_NAME=opengym` to the `.env` next to the compose file.
Nothing moves.

**Move to the new name** (from the folder with the compose file and its `.env`):

```sh
docker compose -p opengym down                      # stops 0.1.0; volumes are kept
docker volume create forklift_pgdata
docker run --rm -v opengym_pgdata:/from:ro -v forklift_pgdata:/to alpine cp -a /from/. /to/
docker compose pull && docker compose up -d         # now runs as forklift-*
# Sign in, check your data is there, then:
docker volume rm opengym_pgdata
```

The `./data` folder is a bind mount, not a volume, so it needs nothing.

If `up` already ran under the new name before the copy, it made an empty `forklift_pgdata` and a
second stack that cannot get the port. Stop it first with `docker compose down` (no `-v`), remove
that empty volume with `docker volume rm forklift_pgdata`, then run the steps above. Never run both
stacks on the same volume at once.
