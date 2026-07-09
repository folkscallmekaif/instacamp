# InstaCamp

Follow & like exchange. People complete tasks (follow on Instagram, like a post,
join a Telegram channel) to earn credits, then spend credits to promote their own
account. No sign-up: each browser gets an anonymous ID stored in localStorage and
the server tracks its credits.

## Run

```
node server.js
```

Then open http://localhost:3000

No dependencies, no npm install. Data is stored in `data/db.json`.

## Economy

| Action | Credits |
|---|---|
| New visitor welcome bonus | +6 |
| Complete a task | +2 |
| Promotion cost per follower/like/member | -3 |

Change these numbers at the top of `server.js`.

## Redeem codes (admin)

- Open http://localhost:3000/admin.html
- The admin key is printed when the server starts and saved in `data/admin-key.txt`
- Create a code (e.g. `WELCOME10`, gives 10 credits, max 100 uses)
- Users enter it in the "Redeem Code" tab

## Host free on Netlify

The `netlify/functions/api.mjs` function replaces `server.js` in the cloud and
stores data in Netlify Blobs (free, persistent).

1. Push this folder to a GitHub repository
2. On [app.netlify.com](https://app.netlify.com): **Add new site → Import an existing project** → pick the repo
3. Build settings are read from `netlify.toml` automatically — just click **Deploy**
4. In **Site configuration → Environment variables** add `ADMIN_KEY` = a secret
   of your choice (this is the key you enter on `/admin.html`)
5. Redeploy after adding the variable

Local development still works with `node server.js` (uses `data/db.json` and
the key from `data/admin-key.txt` instead).

## Notes

- Credits are tied to the browser. Clearing browser data resets the anonymous ID.
- Claiming a task requires waiting 10 seconds after opening the link; one claim
  per task per browser. This is honor-system — the server cannot verify a real
  follow happened.
- Engagement exchanges violate Instagram/Telegram terms of service; use at your
  own risk.
