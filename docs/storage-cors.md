# Firebase Storage setup for large uploads

Files up to 4 MB are uploaded through `/api/media/upload`. Larger files (most
Reels, and big photos) are sent by the browser straight to Firebase Storage
through a 15-minute signed URL, because Vercel refuses request bodies over
4.5 MB. For that to work, the bucket must accept `PUT` requests from the app's
origin.

Without this, small uploads still work. A large upload fails, and the composer
says to check this setup.

## 1. Allow uploads from the app (CORS)

Create `cors.json`, listing your production URL and the local dev URL:

```json
[
  {
    "origin": ["https://social-media-tool--skillizee-products.asia-southeast1.hosted.app", "http://localhost:3000"],
    "method": ["PUT"],
    "responseHeader": ["Content-Type"],
    "maxAgeSeconds": 3600
  }
]
```

Apply it to the bucket named in `FIREBASE_STORAGE_BUCKET` (by default
`<project-id>.firebasestorage.app`):

```bash
gcloud storage buckets update gs://YOUR-BUCKET --cors-file=cors.json
```

To check it:

```bash
gcloud storage buckets describe gs://YOUR-BUCKET --format="default(cors_config)"
```

## 2. Clean up abandoned uploads (recommended)

A direct upload lands under `social-media/<account>/incoming/` and is moved or
made public only when the app finalizes it. If the browser tab closes in
between, the file stays there. This lifecycle rule deletes leftovers after
one day:

```json
{
  "rule": [
    {
      "action": { "type": "Delete" },
      "condition": { "age": 1, "matchesPrefix": ["social-media/skillizee/incoming/", "social-media/ccis/incoming/"] }
    }
  ]
}
```

```bash
gcloud storage buckets update gs://YOUR-BUCKET --lifecycle-file=lifecycle.json
```

## 3. Service account permission

The signed URL is created with the `FIREBASE_CLIENT_EMAIL` service account,
which already writes to this bucket for small uploads, so no new role is
needed.
