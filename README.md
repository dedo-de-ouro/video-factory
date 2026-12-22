# Video Factory

You send a request with a channel, a topic, languages and platforms. The factory researches, writes, narrates, animates, translates and hands you files ready for YouTube, TikTok and Instagram. You choose which AI does each part.

![A video page waiting for script approval](docs/screen.jpg)

**What it does today:** takes a video from script to final files in Portuguese, English and Spanish, with your approval along the way, and publishes it on YouTube.

**What it doesn't do yet:** publish on TikTok and Instagram, or fetch results from any platform. For those two you get files ready to upload.

**What has been tested for real:** script, scene and preview with Claude Code and the Edge voice, on Windows. OpenRouter and publishing on YouTube have only been tested against simulated servers. Codex and Pexels haven't been tested yet.

## Install

You need Node 22.19 or newer, FFmpeg, Google Chrome and Python 3.

```
npm ci --ignore-scripts
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt
node factory.ts options
```

On Mac and Linux, Python is at `.venv/bin/python`. The last command shows what is ready and what is missing. To use OpenRouter or Pexels, copy `.env.example` to `.env` and fill in the key.

## Open the app

```
npm start
```

Open `http://127.0.0.1:4600`.

- **Channels**: add groups and the channels inside them.
- **New video**: make a request.
- **Videos**: follow progress, approve, ask for changes and download the files.

**Theme**, at the top, changes the colors and switches between light and dark.

Keep the terminal open while videos are being made.

## Groups and channels

A **group** is a category, such as Cooking. It holds the tone, visual style, colors, rules and where your approval is mandatory. A **channel** lives inside a group and holds its usual languages and platforms. It follows the group, but can have its own style and extra rules.

The six groups included are examples from `templates/`, copied only on first use. Change them, archive them or create others. Your groups and channels are stored in `data/`, outside Git.

Not sure where to start? In **New group** or **Add channel**, write your idea and choose **Fill in with AI**. It suggests the name, tone, visual style, colors and rules with Claude Code or Codex. Nothing is saved until you review it.

This registers the channel in the factory. To open it on YouTube, TikTok and Instagram, choose **Launch kit** on the channel. You get names, handles, profile texts within each platform's limit, a picture, a cover, a checklist and ideas for the first videos. You open the accounts yourself, because no platform lets a program do it.

To add a group from the terminal, copy a file from `templates/`, change the names and run:

```
node factory.ts register my-group.json
node factory.ts channels
```

## Publish on YouTube

You set this up once. YouTube allows up to 100 uploads a day.

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable **YouTube Data API v3**.
2. Set up the OAuth consent screen with the **External** audience, then set its publishing status to **In production**. In **Testing**, the connection expires every 7 days.
3. Create an OAuth client of the type **Desktop app**.
4. Copy its ID and secret to `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` in `.env`, and open the app again.
5. In **Channels**, choose **Publishing** on a channel and connect the account of each language. Google may warn that the app isn't verified: it is your own project.

Say whether the videos are made for kids and what happens when one is approved: wait for you, which is the default, or publish by itself as private, unlisted or public. Title, description, tags and captions go along. If the connection drops, trying again continues from where it stopped.

From the terminal:

```
node factory.ts publish <id> youtube en-US --visibility private
```

**Why not the others?** TikTok doesn't approve apps made for personal use. Instagram is possible, but needs a Meta business app and isn't done yet.

## Create a video from the terminal

```
node factory.ts create --channel curiosities --topic "Why ice floats"
```

Or with every option, starting from [request.example.json](request.example.json):

```
node factory.ts create request.example.json
```

The factory stops at the script, at the preview and before publishing. Approve, or say what to change:

```
node factory.ts approve <id>
node factory.ts redo <id> scenes "make the number bigger" --scene hook
```

If something fails, `node factory.ts resume <id>` resumes from the step that stopped.

| Command | What it does |
|---|---|
| `create` | Create a video |
| `approve` | Approve the current step |
| `redo` | Redo a step, with an optional correction |
| `resume` | Resume |
| `show`, `list` | Show one video, list all |
| `limit` | Change the spending limit |
| `publish` | Publish a finished video on YouTube |

| Request field | What it is | Default |
|---|---|---|
| `channel`, `topic` | Required. `node factory.ts channels` shows the channel codes | |
| `duration` | Length in seconds | 90 |
| `languages` | `pt-BR`, `en-US`, `es-MX`. The first is the original | the channel's |
| `platforms` | `youtube` (landscape), `tiktok` and `instagram` (portrait) | the channel's |
| `scenes` | `code` (animation), `image` (AI), `video` (AI), `stock` (Pexels footage) or `auto` | `code` |
| `providers` | Who does each part: `claude-code`, `codex`, `openrouter/<model>`, `edge` | see the example |
| `approve` | Where to wait for you: `script`, `preview`, `publishing`. An empty list makes it automatic | all three |
| `min_score` | Minimum score. Below it, the video waits for you even in automatic mode | 75 |
| `limit_usd` | Spending limit in US dollars. At zero, nothing paid is used | 0 |
| `music` | Background music, a file in `music/` | none |

A group can always require your approval. In the examples, Kids and Religion require it for the script and for publishing.

**About the limit:** the price of AI video is calculated beforehand. Paid text, images and voice only report their cost afterwards, so the last call may go slightly over the limit. Set a limit on your OpenRouter key too.

## API

`npm start` also opens the API at `http://127.0.0.1:4600/api`, for this computer only.

| Endpoint | Action |
|---|---|
| `GET /api/options` | Groups with channels, languages, platforms and providers |
| `GET /api/kits/:channel?language=` | Launch kit. `POST` creates it, and `/step` marks a step |
| `POST /api/suggest` | Suggest a group from an `idea`, or a channel when you also send `group`. Saves nothing |
| `POST /api/groups`, `POST /api/channels` | Add a group or channel. With `/:id`, change it; with `/:id/archive`, archive or restore it |
| `POST /api/videos` | Create and start. The body is the request |
| `GET /api/videos`, `GET /api/videos/:id` | List and details |
| `POST /api/videos/:id/approve`, `resume`, `redo`, `limit`, `score`, `result` | Approve, resume, redo, set the limit, score, save results. In `approve`, send the `step` the person saw |
| `POST /api/videos/:id/publish` | Publish. Send `platform`, `language` and `visibility` |
| `GET /api/accounts/:channel` | Accounts connected to a channel. `POST` changes the settings; with `/connect` or `/disconnect`, connect or disconnect |
| `GET /api/videos/:id/files/...` | Preview and final files |
| `GET /api/lessons`, `POST /api/learn`, `POST /api/lessons/:id` | Lessons and learning |

## Scores and learning

1. **Technical gate:** size, length, sound and volume. A video that fails doesn't move on.
2. **Score before publishing:** hook 25, clarity 25, visuals 20, pacing 15, originality 15. For `review`, use a different AI from the one that made the video.
3. **Real score:** retention 45, clicks 25, engagement 15, followers 15, compared with videos from the same channel, platform, language and time window. It appears once there are at least 5 videos to compare with.

`node factory.ts learn <channel>` looks for patterns in your corrections and results, and proposes lessons. Each one needs 2 corrections or 5 videos as evidence. A lesson is only used after you approve it with `node factory.ts lesson <number> approved`, and it can be undone with `undone`.

Videos, scores, results and lessons stay in `data/`, outside Git.

## How it's organized

```
core/         request, steps, costs and database
providers/    one file per AI service
composition/  builds and renders the video with HyperFrames
platforms/    rules for each platform
learning/     scores and lessons
skills/       AI instructions for script, scene, translation, review, channel and launch
templates/    example groups
web/          the app screens
api/          local API
```

To publish to another platform, follow `platforms/types.ts` and register it in `platforms/publishers.ts`.

To add a provider, create a file in `providers/` that follows `providers/types.ts` and register it in `providers/index.ts`.

Scene code is written by AI. It is checked and runs in a page with no internet access and without your keys. Don't accept ready-made scenes from strangers.

```
npm test                 rules, in seconds
npm run test:full        a full test video, at no cost
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). For security issues, see [SECURITY.md](SECURITY.md).

## Licenses

This project is MIT licensed. It uses [HyperFrames](https://github.com/heygen-com/hyperframes) (Apache 2.0) and [GSAP](https://gsap.com/licensing/) (its own free license). The `edge` voice uses the edge-tts package (LGPL 3.0 and MIT), which you install separately, and a Microsoft service: check the terms before publishing videos that earn money.
