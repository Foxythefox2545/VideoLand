# VideoLand — Stage 1

Original responsive video-discovery web prototype built with plain HTML, CSS and JavaScript. No build step or package installation is required.

## Run locally
Open index.html in a browser, or use VS Code Live Server.

## Current prototype
- Responsive desktop and mobile layout
- Original VideoLand visual identity
- Category filters and live search
- Video preview dialogs
- Creator Studio placeholder
- Ctrl/Cmd + K search shortcut

## Stage 1 limitations
This is a front-end prototype. It does not yet include real user accounts, video uploads, streaming, comments, likes, database storage, or admin tools. Those require a backend, database, and media storage.

## Planned architecture
- Frontend: HTML/CSS/JavaScript prototype
- Backend/API: Node.js
- Database: PostgreSQL
- Media: object storage and a video processing pipeline
- Hosting: Render


## Cloudflare deployment
- Frontend: Cloudflare Pages (`videoland-635.pages.dev`)
- API: Cloudflare Worker (`videoland-api.qzzszkeeu8is.workers.dev`)
- Database: Cloudflare D1 (`videoland-db`, EU jurisdiction)
- Direct messages use message requests: recipients must accept before either user can chat. Users can block other accounts.
- Passwords are PBKDF2-SHA-256 hashed; session tokens are stored as hashes in D1. The browser keeps the short-lived session token in sessionStorage.
