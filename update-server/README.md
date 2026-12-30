# Update server

Runs at `updates.excaliself.com`. Every Excaliself instance asks it once a UTC
day for the latest release, unless its admin sets `UPDATE_CHECK=false`. It
answers from GitHub's latest release and counts the request, so checks in a day
are the instances running that day.

It stores one row per day and version, with the number of checks and how many
were an instance's first. It never stores IP addresses or anything else about
an instance. The [docs](https://excaliself.com/docs/environment/#update-check)
and the [privacy page](https://excaliself.com/privacy/) promise this, so change
them if this changes.

The counts are an estimate, because anyone can send a request. At most 20 checks a
day count from one IP address (one /64 for IPv6). The addresses are kept in
memory for that day only.

The website shows yesterday's count from `GET /v1/instances`. It is rounded down
to 50, and is 0 below 100, which hides it.

## See the counts

In the container's terminal:

```bash
node stats.ts
```

## Deploy on Coolify

1. Add an application from this repository with the **Dockerfile** build pack
   and the base directory `/update-server`.
2. Set the domain to `https://updates.excaliself.com` and the port to `3000`.
   The DNS record must be proxied by Cloudflare, which sends the caller's address
   in `CF-Connecting-IP`. Without it, all instances share one limit of 20.
3. Add a volume mounted at `/data`. Without it, each deploy resets the counts.
4. Keep access logs off in the proxy, because they contain IP addresses.
5. Check it from another network. This counts one check:

   ```bash
   curl -X POST "https://updates.excaliself.com/v1/check?version=0.0.0"
   ```

   Cloudflare must not show this request a challenge or block it.

## Run it locally

```bash
PORT=4000 node server.ts
```

Point a production build of the app at it with
`UPDATE_CHECK_URL=http://127.0.0.1:4000/v1/check`. The dev server never sends
checks.
