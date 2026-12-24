# Admin

The admin is a set of pages at `/admin` on the website (`lambrk-web`), backed by the `/api/admin` routes here.

## First-time setup

The admin account and the web addresses the admin may be used from are kept in the database, not in `.env`.

```bash
npm run admin:set
```

It asks for the email, a password of at least 8 characters, and the allowed web addresses (for example `https://www.lambrk.com`). Run it once on every new database, the live server included: with no address saved, browsers are refused. Running it again resets the password. A change to the addresses made by the script reaches a running server within 30 seconds.

Afterwards the email, password and addresses can be changed on the admin's Settings page. The address you are using can't be removed there.

On the website, set `NEXT_PUBLIC_ADMIN_API_URL` to this server.

## Optional settings (`.env`)

| Variable | Default | For |
| --- | --- | --- |
| `ADMIN_JWT_SECRET` | `JWT_SECRET` | Signs admin sign-ins |
| `ADMIN_JWT_EXPIRES_IN` | `12h` | How long a sign-in lasts |
| `ADMIN_UPLOAD_DIR` | `admin-uploads/` | Where admin files are kept |
| `ADMIN_MAX_UPLOAD_MB` | `200` | Largest admin upload |

## Pages

| Page | What it does |
| --- | --- |
| Overview | Review queue, account and content counts, 14 days of sign-ups |
| Moderation | Dismiss, remove or reopen flagged content |
| Reports | Child safety, post and chat reports |
| Users | All accounts; a row opens the account's page |
| Crashes | App crash reports and stack traces |
| Announcements | Push maintenance and other news to every install |
| Files | Everything stored on the server: user media, chat attachments and admin uploads. Only admin uploads can be uploaded, downloaded or deleted here; chat attachments are listed but never opened |
| API keys | Keys for outside apps, and which APIs they may read |
| Settings | Admin sign-in and allowed web addresses |

Lists sort and filter from their column headers. Filtering happens on the server, so it covers every row. Days are whole days in UTC.

**A user's page** shows their profile, counts, devices and recent posts, comments, reports, flags, security events (with IP address) and crashes. From it you can ban or unban, sign them out everywhere, and remove a post or comment. It never shows passwords, sign-in tokens or message contents, and shows age rather than date of birth.

**Announcements** go to every install of the Android app. The title is at most 100 characters and the message 3,500 bytes. A sent notification can't be taken back; sending again with the same `announcementId` replaces it.

## API keys

Under **API keys**, mark an API external or internal and make or revoke keys. A key is shown once, when it is
made; only its hash is stored. See [API.md](API.md#api-keys-outside-apps).

## Behaviour to know

- Banning and "sign out everywhere" delete refresh tokens and notification devices. An access token already issued works until it expires.
- An admin sign-in also lasts until it expires, even after the password is changed.
- Sign-in and password changes are limited to 10 attempts in 15 minutes.
- Indian law (POCSO s.19) requires child safety matters to be reported to the police. Act on those reports first.
