# Docker image sizes

Measured on 2026-12-27 with Docker Desktop. "Disk" is what `docker images` shows; "download" is the compressed size.

| Image                     | Before (disk / download) | After (disk / download) | Used by                     |
| ------------------------- | ------------------------ | ----------------------- | --------------------------- |
| `aiwta-playwright-worker` | 5.38 GB / 1.44 GB        | 2.38 GB / 639 MB        | browser-worker, test-runner |
| `aiwta-app`               | 1.92 GB / 444 MB         | 724 MB / 171 MB         | api, migrate                |
| `aiwta-web`               | part of `aiwta-app`      | 249 MB / 61 MB          | web                         |
| golden-site               | 226 MB / 56 MB           | 112 MB / 30.5 MB        | demo page                   |

An earlier version of this report listed 6.85 GB for the worker. That number could not be reproduced.

## What made the difference

- **Build tools stay out.** Each image is built in stages, and only compiled code and production packages are copied into the last one.
- **Smaller browsers.** The worker has the headless Chromium shell and WebKit. Both workers only run browsers headless.
- **Slim base images.** Debian slim for the API and workers, Alpine for the dashboard and demo page.
- **No duplicated files.** `chown -R` on the whole workspace stored every file twice.

## Things to know

- The Playwright version is written in `playwright-worker.Dockerfile` and in `apps/browser-worker/package.json`. Change both together.
- `db:seed` does not run inside the API image. Seeding only checks the connection, so production does not need it.
- The dashboard build downloads fonts from Google. If that fails, build again.

## Further options

| Option                                           | Estimated saving        | Trade-off                                            |
| ------------------------------------------------ | ----------------------- | ---------------------------------------------------- |
| Ship only the system libraries the browsers need | A few hundred MB        | The list must be checked at every Playwright upgrade |
| Drop WebKit                                      | Over 400 MB             | No iPhone profile                                    |
| Separate image for migrations                    | About 120 MB on the API | One more image to build                              |
| Delete unused Prisma files                       | About 60 MB             | May break on a Prisma upgrade                        |

Recommendation: stop here. The remaining options save little or remove a feature. Bundling the browser fonts locally would improve build reliability more than any of them.
