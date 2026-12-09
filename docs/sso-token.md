# Cross-tool SSO token

How the Social Media Tool tells the LinkedIn and Podcast tools who the user is,
without passing a password.

## The flow

1. The user clicks the LinkedIn or Podcast tool in the Social Media Tool.
2. The Social Media Tool calls `GET /api/auth/sso` and gets a token that is valid
   for 60 seconds.
3. The browser navigates to `<sibling-url>?sso_token=<token>`.
4. The sibling tool verifies the token, signs the user in and removes
   `sso_token` from the URL.

Tokens going the other way work the same: a sibling tool that redirects to
the Social Media Tool with `?sso_token=` signs the user in via
`POST /api/auth/sso`.

The old `?sso=base64(email:password)` link is still accepted on the way in.
That is so sibling tools that haven't been updated yet keep working. The
Social Media Tool no longer sends it.

## Format

```
v1.<payload>.<signature>
```

- `payload` is the base64url (no padding) encoding of a UTF-8 JSON object:
  `{ "sub": "<email>", "aud": "skilizee-sso", "iat": <unix s>, "exp": <unix s> }`
- `signature` is the base64url (no padding) HMAC-SHA256 of the string
  `"v1.<payload>"`, keyed with the shared `SSO_SECRET`.

To verify a token, a sibling tool must do all of the following:

1. Check that it splits on `.` into exactly 3 parts and the first part is `v1`.
2. Recompute the signature and compare it in **constant time**.
3. Check that `aud === "skilizee-sso"` and `exp > now`.
4. Look up `sub` in `skilizee_users` and apply its own role check.

Reference implementation: `verifyToken` in `src/lib/auth/core.js`. It uses only
`node:crypto` and can be copied as is.

## Setup

- Set `SSO_SECRET` (at least 32 characters) to the **same** value in all three
  tools. It must be a different value from `SESSION_SECRET`.
- A token can be replayed within its 60 seconds. Keep it out of logs and
  analytics. Strip it from the URL as soon as it has been read.
