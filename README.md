# Video Factory

You send a request with a channel, a topic, languages and platforms. The factory researches, writes, narrates, animates, translates and hands you files ready for YouTube, TikTok and Instagram. You choose which AI does each part.

![The script of a video, ready to edit and approve](docs/screen.jpg)

**What it does today:** takes a video from script to final files in Portuguese, English and Spanish, with your approval along the way, and publishes it on YouTube.

**What it doesn't do yet:** fetch results from any platform. TikTok and Instagram need a free Buffer account to be posted to; without it, you get files ready to upload.

**What has been tested for real:** a 15-second video from request to final files, with Claude Code and the Edge voice, on Windows. In a second one, up to the preview, a recurring character looked the same in all three scenes. The style examples and one style imported from GitHub were also drawn for real. Two 60-second portrait videos went to YouTube Shorts as private, one of them with satellite maps and museum pieces. Codex and the free models on OpenRouter drew the same scene about why ice floats, and a free one translated a script, but neither has made a whole video yet. In the **Test** tab, writing your own request and the paid pictures and videos have only been tested against simulated servers. Waiting for a crowded free AI and everything paid on OpenRouter have only been tested against simulated servers. Pexels hasn't been tested yet.

## Install

You don't need any key or social media account to make your first video. You need the programs below and one AI account: Claude Code, with a paid Claude plan, is the default.

**1. Install the programs.** On Windows, open PowerShell and run one line at a time. Skip what you already have:

```
winget install Git.Git
winget install OpenJS.NodeJS.LTS
winget install Python.Python.3.13
winget install Gyan.FFmpeg
winget install Google.Chrome
winget install Anthropic.ClaudeCode
```

On Mac, use `brew install git node python ffmpeg` and `brew install --cask google-chrome claude-code`. Node must be 22.19 or newer, and Python 3.9 or newer.

**2. Open a new terminal and sign in to Claude.** The new terminal is what makes the programs show up:

```
claude auth login
```

**3. Download the factory and prepare it:**

```
git clone https://github.com/dedo-de-ouro/video-factory
cd video-factory
npm ci --ignore-scripts
npm run setup
```

The last command prepares the free voice and lists what is missing, with the command that installs it. Run it again until it says **All set**.

If PowerShell says that running scripts is disabled, type `npm.cmd` instead of `npm`.

**Other AIs, optional:** Codex can take the place of Claude Code, though it hasn't made a whole video yet. For OpenRouter or Pexels, copy `.env.example` to `.env` and fill in the key. Then open **AIs** in the app to see if it is ready or to add another model.

## Open the app

```
npm start
```

Open `http://127.0.0.1:4600`.

**With two clicks, on Windows:** open **Video Factory.cmd** in the factory's folder. It checks what is missing, starts the factory and opens the browser. To have an icon on the desktop, run this once, and again if you move the folder:

```
npm run shortcut
```

The window it opens is the factory working: closing it closes the factory. An interrupted video continues the next time you open it.

**Your first video:** in **New video**, write the topic, keep one language and shorten the length, then choose **Create video**. The factory stops for you to read the script and again for you to watch the preview. The finished files are on the video's page. Expect to wait: in our test, a 15-second video took about 15 minutes, most of it drawing the scenes.

- **Channels**: your accounts in each social network, with their pictures, and a button to connect another. In **Groups and styles**, add groups and the channels inside them.
- **Styles**: choose how the scenes are drawn, or add your own style.
- **New video**: make a request.
- **Today**: the page that opens first. It shows, one at a time, the scripts, previews and videos that wait for your decision, what is being made, and what to post.
- **Queue**: prepare many videos at once, approve the scripts, and choose which ones are created first. Scripts and final videos move on while another video is drawn. **Change style** gives another look to videos that were not drawn yet, and keeps the script and the narration. Each tab also shows who does each step.
- **Videos**: find a video, follow its progress, edit the script, ask for changes and download the files. A video you don't want can be discarded: it leaves the lists, nothing is erased, and you can bring it back.
- **AIs**: see which ones can do each job, what is free, in your plan or paid, add others and compare them.
- **Posts**: the plan of each channel. What goes out on each day, how many videos to keep ready and the accounts. **Post now** sends a finished video without waiting for its day.

At the foot of the menu, a notice always shows what the factory is doing now and how far it is. Tap it to see everything in progress and what comes next. On a phone, it is at the top.

![Today, with a preview to approve, a video being made and what to post](docs/today.jpg)

![New video, with the topic, channel, languages, platforms and style](docs/new-video.jpg)

While a video is made, its page shows how far it is, about how long is left and who does each step. **Time and costs** opens how long each step took, how full your Claude plan's 5-hour and weekly limits are, and what each paid AI has charged. The times come from the videos already made on your computer, so the first estimate is rough.

![A video being made, as a line of seven stations, with its progress, the time left and the AI of each step](docs/progress.jpg)

## Choose who does each step

Everything comes ready, so you can skip this.

**1. Add your AIs.** In **AIs**, **By job** shows only the ones that can do each job, separated into free, in your plan and paid. To add one, open **Registered** and choose **Register AI**, then what it is for (text, video or both) and where it comes from: Claude, Codex or an OpenRouter model, free or paid. An AI kept for text isn't offered for the drawings, and the other way around. The factory asks it for one word before saving, so only an AI that works gets in. A paid one has the most it may spend per video. **Best free of the day** picks the best free model each time it is used.

![AIs by job, with the one that does each part and whether it is free, in the plan or paid](docs/ais.jpg)

**2. Compare them, if you want.** In **AIs**, open **Test**, choose what to test and mark the AIs. They all get the same request, and you see the answers side by side, with the time and the cost.

- **Text** and **Picture and video**: you write the request. The free AIs and the ones in your plan draw and animate with code. Ready pictures and videos are paid, and the expected price shows before you start.
- **Translation** and **Review**: a ready example, with an automatic check.

One tap puts the one you liked in that step. No video is created. The test counts toward your plan's limit, and paid models are charged.

![Three AIs that drew the same scene, side by side, with the check, the time and the cost](docs/test-ais.jpg)

**3. Choose what each one does.** In **Queue**, each tab ends with **Who does what**. Tap a step to change the AI or its model (Claude Opus, Sonnet or Haiku, or the ones your ChatGPT account offers in Codex), write what you want from it, or choose the narrator, the pace, the style, where to stop for your approval and who can watch on YouTube. It is saved right away and counts for the next videos. **Back to the default** undoes it.

**Economy mode**, in the first tab of **Queue**, sends the translation, the review and, if you want, the drawings to free AIs. When they are all crowded, the video waits and the others go on. You choose what happens then: after one hour an AI of your plan does the step, or it waits until a free one works, or it asks you. If the free requests of the day are over, it doesn't wait the hour. The factory must stay open to try again.

![Economy mode, with a video waiting for a free AI and the free requests used today](docs/economy.jpg)

![Who does what, with the AI and the model that write the script and what is asked of them](docs/who-does-what.jpg)

**4. Follow each video as a line of stations.** Its page has one tab per step: Script, Translation, Narration, Scenes, Preview, Review and Publish. Each one shows how it is going, who does it, what came out, its settings and its approval. What you change there is only for that video.

**Edit the script by hand:** in the **Script** station, click any text to change it, and move, add or take out scenes. Only what changed is made again: the narration, and the drawings of those scenes.

**Didn't like something?** **Try another AI** rewrites one line or the whole script, draws one scene or all of them again, or reviews the final video again. The current version stays until you compare the two and choose. The new text uses only the facts already found; for new research, use **Ask for a change**.

**An AI stopped halfway?** Hand only what is missing to another one. The scenes that are ready stay.

**Theme**, the icon at the top right, changes the colors and switches between light and dark. On a phone, it is in **Settings**.

**Language of the screens:** at the top right, next to the theme, choose English, German, Spanish, French, Italian, Japanese, Korean, Brazilian Portuguese or Simplified Chinese. It is saved in the browser and doesn't change the language of your videos. Some rare technical errors, the terminal and this guide stay in English.

To add a language, copy a file in `web/lang/`, name it with the language code, such as `nl.json`, and translate the text on the right of each line, keeping `{0}` and `{1}`. Change `name` too: that is what the menu shows. Reload the page and it is there. `npm test` tells you if a text is missing.

Keep the terminal open while videos are being made. To close the factory, press Ctrl+C in it.

## Use it from your phone

The computer does the work and the phone shows the screens, at home or away. This uses [Tailscale](https://tailscale.com), which connects your devices in a private network.

1. Install Tailscale on the computer and on the phone, and sign in to the same account on both.
2. On the computer, run the command below. The first time, it may show a link to turn on HTTPS. It ends by showing your address, such as `https://my-pc.tail1234.ts.net`.

   ```
   tailscale serve --bg 4600
   ```

3. Copy `.env.example` to `.env`, if you haven't yet, and fill in the address: `FACTORY_ADDRESS=my-pc.tail1234.ts.net`
4. Close the factory, run `npm start` again and open the address on the phone.

The computer must be on, awake and with the factory open. Connect YouTube accounts on the computer; after that, you can publish from the phone.

Everyone in your Tailscale network can use the factory, so don't invite people you don't trust. With HTTPS on, the computer's name goes to a public list of certificates; rename the computer in Tailscale first if that bothers you. Don't use `tailscale funnel`, which opens the address to the internet: the factory refuses it. To stop sharing, run `tailscale serve reset`, which removes everything you share with `serve`.

## Groups and channels

A **group** is a category, such as Cooking. It holds the tone, visual style, colors, rules and where your approval is mandatory. A **channel** lives inside a group and holds its usual languages and platforms. It follows the group, but can have its own style and extra rules.

The six groups included are examples from `templates/`, copied only on first use. Change them, archive them or create others. An archived one that was never used can be deleted. Your groups and channels are stored in `data/`, outside Git.

Not sure where to start? In **Channels**, open **Groups and styles**. In **New group** or **Add channel**, write your idea and choose **Fill in with AI**. It suggests the name, tone, visual style, colors and rules with Claude Code or Codex. Nothing is saved until you review it.

This registers the channel in the factory. To open it on YouTube, TikTok and Instagram, choose **Launch kit** on the channel, in **Groups and styles**. You get names, handles, profile texts within each platform's limit, a picture, a cover, a checklist and ideas for the first videos. You open the accounts yourself, because no platform lets a program do it.

## Styles

A **style** says how the scenes look and move. Twenty are included as examples to use, change or duplicate:

![The Styles screen, with an example picture of each style](docs/styles.jpg)

| Style | Good for |
|---|---|
| Flat shapes | Almost anything |
| Paper cutout | Stories, kids |
| Bold ink | Adventures, sports, legends |
| Infographic | Numbers and comparisons |
| Whiteboard | Lessons, how things work |
| Stick figures | Humor, curiosities, everyday situations |
| Vintage map | History, journeys, battles |
| Isometric | Technology, cities, machines |
| Pixel art | Games, nostalgia |
| Soft anime | Emotional stories |
| Watercolor storybook | Kids, religion, calm stories |
| Moving type | Quotes, short lists, news |
| Editorial collage | News, biographies, culture |
| Geometry lesson | Math, physics, technology |
| Deep zoom | Details and materials of an object |
| Exploded view | What is inside an object and how it works |
| Blueprint | Buildings, inventions, machines |
| Modern map | Places, routes, geopolitics |
| Silhouette story | Tales, legends, suspense |
| Case file | Old crimes and mysteries, without shocking images |

Maps are drawn by the AI from what it knows: shapes are simplified, so check borders and positions before you publish.

Choose a channel's usual style in **Channels**, under **Groups and styles**, and a different one for a single video in **New video**. In **Styles**, tap the star of the ones you like: they come first wherever you choose a style.

To add one, open **Styles**. Choose **New style** to start from an idea, or **Import style** to start from the text of a style you found or from a GitHub link to one: a `.md` or `.txt` file, or a folder with a `STYLE.md`. The AI adapts it to what the scenes can do, and you review it before saving. You can also duplicate a style and change the copy. **Draw example** makes one real scene, so you see the result before using it in a video. It uses your Claude Code or Codex plan and takes several minutes.

An imported style is adapted, not reproduced: detailed drawings, such as anime, come out simpler than in the original. Styles you add stay in `data/`. Check the license of a text before you import it or share the result.

If the channel has a recurring **character**, describe it in **Edit**, under **Own style**: name, age, face, hair, clothes and colors. It is drawn once, and every animated scene starts from that drawing. AI images and videos only receive the description, so there it may vary more.

## Add a group from the terminal

To add a group from the terminal, copy a file from `templates/`, change the names and run:

```
node factory.ts register my-group.json
node factory.ts channels
```

![Channels, with the accounts connected in YouTube, TikTok and Instagram](docs/channels.jpg)

## A channel with many videos

![Posts, with how long the videos last, the one that waits for approval and what goes out on each day](docs/posts.jpg)

In **Posts**, turn on **Post by itself** and the factory keeps the channel going:

- **When:** the days, up to 3 videos a day and the time of each one. Each finished video takes the next free place.
- **Order:** mix the subjects, so two of the same don't come in a row, or finish one series before the next. The subject comes from the name of the script files: `rome-01-roads.json` is about Rome. **Swap** changes two videos.
- **Days ready:** the factory makes only what is missing to have 3, 7 or 14 days ready. The others wait and use nothing of your AI plan. With 3 videos stopped by an error, it makes no more until you look.

Only what you approved goes out. The plan starts off, and a video that asks for private, unlisted or no publishing keeps that choice. The computer has to be on to make videos and to fill the places that open in Buffer.

## Publish on TikTok and Instagram

TikTok and Instagram only let approved apps post to everyone, so the factory uses [Buffer](https://buffer.com), which has that approval. Its free plan has 3 accounts, with 10 posts waiting in each one.

1. Create an account in Buffer and connect TikTok and Instagram there. Instagram must be a professional account.
2. In [Settings, API](https://publish.buffer.com/settings/api), create a key with permission to read and write posts and assets.
3. Paste it in `BUFFER_API_KEY`, in `.env`.
4. In **Posts**, choose **I pasted it, test**. With one account of each network and one language they are connected at once. Otherwise, choose the account of each language.

The factory sends each video with its date and Buffer posts it, even with the computer off. When one goes out, the next takes its place. On TikTok they always go with the AI label.

Without Buffer, the video shows up in **Today** on the day, with the file and the text ready. On a phone, **Send to** opens the list of apps with the video.

## Publish on YouTube

You set this up once. YouTube allows up to 100 uploads a day.

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable **YouTube Data API v3**.
2. Set up the OAuth consent screen with the **External** audience. If **Publish app** is disabled, fill in the links in **Branding**: this repository as the home page, [PRIVACY.md](PRIVACY.md) as the privacy policy and [LICENSE](LICENSE) as the terms of service. Then choose **Publish app**, so the status is **In production**. In **Testing**, the connection expires every 7 days.
3. Create an OAuth client of the type **Desktop app**.
4. Copy its ID and secret to `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` in `.env`, and open the app again.
5. In **Channels**, choose **Connect account** and connect the account of each language. Google may warn that the app isn't verified: it is your own project.

**YouTube Shorts** uses the same account and takes portrait videos of up to 3 minutes. If a finished video was made only for TikTok or Instagram, choose **YouTube Shorts** on its page to use the same file.

Say whether the videos are made for kids and what happens when one is approved: wait for you, which is the default, or publish by itself as private, unlisted or public. Title, description, tags and captions go along. If the connection drops, trying again continues from where it stopped.

On the dates of the plan, a video goes up private and opens to everyone at its time, even with the computer off.

**Publish everywhere now**, in the **Publish** step of a finished video, sends it to all its platforms with one button, as public unless you choose otherwise for YouTube. What already went out isn't sent again, and what waits for a date opens now. So far, this button has only been tested against simulated servers.

From the terminal:

```
node factory.ts publish <id> youtube en-US --visibility private
```

**Why not TikTok and Instagram directly?** TikTok doesn't approve apps made for personal use, and Instagram needs a Meta business app. That is why they go through Buffer.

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
| `setup` | Prepare the voice and show what is missing |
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
| `platforms` | `youtube` (landscape), `shorts`, `tiktok` and `instagram` (portrait) | the channel's |
| `style` | Code of a style, such as `paper-cutout` | the channel's |
| `scenes` | `code` (animation), `satellite` (opens with a trip from space to the place, with real museum objects), `image` (AI), `video` (AI), `stock` (Pexels footage) or `auto` | `code` |
| `providers` | Who does each part: `claude-code`, `codex`, `openrouter/<model>`, `edge` | see **Who does what** |
| `notes` | What you want in each step: `script`, `translation`, `scenes`, `review` | see **Who does what** |
| `voices`, `pace`, `pause` | A voice from `languages.json` for each language, `slow`, `normal` or `fast`, and `short`, `normal` or `long` | see **Who does what** |
| `visibility` | Who can watch when it is published by itself: `private`, `unlisted`, `public` or `none` | the account's |
| `approve` | Where to wait for you: `script`, `preview`, `publishing`. An empty list makes it automatic | all three |
| `min_score` | Minimum score. Below it, the video waits for you even in automatic mode | 75 |
| `limit_usd` | Spending limit in US dollars. At zero, nothing paid is used, except an AI with its own limit on the **AIs** screen | 0 |
| `music` | Background music, a file in `music/` | none |

A group can always require your approval. In the examples, Kids and Religion require it for the script and for publishing.

**Free models:** with an OpenRouter key, the **AIs** screen lists the free text models with their scores for drawing (Design Arena) and intelligence (Artificial Analysis), when they have been tested. The list is read again every hour, or right away with **Update list**. In a request file, their codes end in `:free`, and `openrouter/best:free` is the best one at the time. They cost nothing for scenes, translation and review. The script searches the web, which OpenRouter charges for even with a free model, so there it needs a limit: the one on the **AIs** screen, or `limit_usd`.

**About the limit:** the price of AI video is calculated beforehand. Paid text, images and voice only report their cost afterwards, so the last call may go slightly over the limit. Set a limit on your OpenRouter key too.

## API

`npm start` also opens the API at `http://127.0.0.1:4600/api`, for this computer and, if you turn it on, [your own devices](#use-it-from-your-phone).

| Endpoint | Action |
|---|---|
| `GET /api/setup` | What is ready and what is missing on this computer |
| `GET /api/options` | Styles, groups with channels, languages, platforms and providers |
| `GET /api/ais`, `POST /api/ais` | The registered AIs, and add one after testing it. `kind` is `text`, `video` or `both`. With `/:id`, change it; with `/:id/test`, test it; with `/:id/remove`, take it off the list or put it back |
| `GET /api/tests`, `POST /api/tests` | The last result of each AI in the ready example, and run it again with `job` and `ais` |
| `GET /api/lab`, `POST /api/lab` | The AIs that can answer your own request, with prices, and the last answers. `POST` runs it. `GET /:id/file` returns a picture or video that was made |
| `POST /api/flow` | Change who does what in the next videos |
| `GET /api/kits/:channel?language=` | Launch kit. `POST` creates it, and `/step` marks a step |
| `POST /api/suggest` | Suggest a group from an `idea`, or a channel when you also send `group`. Saves nothing |
| `POST /api/groups`, `POST /api/channels` | Add a group or channel. With `/:id`, change it; with `/:id/archive`, archive or restore it; with `/:id/delete`, delete one that is empty |
| `POST /api/suggest-style` | Suggest a style from an `idea`: a sentence, a text or a GitHub link. Saves nothing |
| `POST /api/styles` | Add a style. With `/:id`, change it; with `/:id/archive`, archive or restore it; with `/:id/favorite`, put it first in the lists or not; with `/:id/example`, draw its example. `GET` on the same address returns the picture |
| `POST /api/videos` | Create and start. The body is the request |
| `POST /api/scripts` | Bring scripts written outside the factory, without any AI rewriting them. The body is the request without `topic`, with `scripts`, a list of up to 50, `series`, the subject of each one, if you want, and `approved`, true to go straight to the narration. With `/check`, it only says what each one is or what is wrong with it |
| `POST /api/topics` | Prepare many videos at once. The body is the request, with `topics`, a list of up to 50, in place of `topic`. They stop after the narration, until you send them to the line, unless **When it is ready** says to create by itself |
| `GET /api/agenda` | The finished videos that still have something to post, and the plan of each channel |
| `GET /api/plan/:channel` | The plan of a channel, with the date of every video that didn't go out |
| `POST /api/plan/:channel` | Change it: `on`, `days` (0 is Sunday), `times` (1 to 3), `order` (`mix` or `series`) and `ahead` (0, 3, 7 or 14 days ready) |
| `POST /api/plan/:channel/swap` | Two videos, `a` and `b`, change places |
| `POST /api/plan/:channel/test` | Test the Buffer key and list the accounts there |
| `POST /api/accounts/:channel/link` | Use a Buffer `account` for a `platform` and `language` |
| `GET /api/doing` | What the factory is doing now and what comes next |
| `GET /api/queue` | The lines of work, with the `stage` and `place` of each video |
| `POST /api/queue/send`, `remove`, `order`, `pause` | Send ready videos to the line, take them out, set the whole order (all with `ids`), or pause it (`paused`) |
| `POST /api/queue/style` | Change the style of videos that were not drawn yet. Send `ids` and `style` (empty for the style of the channel) |
| `GET /api/videos`, `GET /api/videos/:id` | List and details |
| `POST /api/videos/:id/approve`, `resume`, `redo`, `limit`, `score`, `result` | Approve, resume, redo, set the limit, score, save results. In `approve`, send the `step` the person saw |
| `POST /api/videos/:id/setup` | Change who does what in one video |
| `POST /api/videos/:id/script` | Save the edited script. Goes back only as far as needed |
| `POST /api/videos/:id/try` | Ask another AI for a `script`, a `line`, a `drawing` or a `review`. `/drop-try` discards it, `/keep-review` uses the new review |
| `POST /api/videos/:id/again` | Record the narration (`voice`) or write the `translation` again. What comes after is made again too |
| `POST /api/videos/:id/pass` | Hand a stopped step to another AI (`ai`). Only what is missing is made |
| `GET /api/videos/:id/pictures` | One picture of each scene |
| `POST /api/videos/:id/publish` | Publish. Send `platform`, `language` and `visibility` |
| `POST /api/videos/:id/publish-all` | Publish on several platforms at once. Send `visibility` and `targets`, a list with `platform` and `language` |
| `POST /api/videos/:id/schedule` | Put a finished video on the next free day, or on the date in `at`. Null takes it off the calendar |
| `POST /api/videos/:id/posted` | Say you posted a version by hand (`platform`, `language`, `done`) |
| `POST /api/videos/:id/discard` | Take a video out of the lists, or bring it back (`on`) |
| `GET /api/networks` | The connected accounts, by social network. `/outside` lists the ones in Buffer that aren't in use yet |
| `GET /api/photos/:id` | The picture of an account |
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
skills/       AI instructions for script, scene, translation, review, channel, launch, style and character
templates/    example groups and styles
web/          the app screens, with their translations in web/lang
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

This project is MIT licensed. The satellite scenes use NASA Blue Marble pictures and Natural Earth maps, both in the public domain, and the museum scenes only use pictures that the Cleveland Museum of Art released under CC0. It uses [HyperFrames](https://github.com/heygen-com/hyperframes) (Apache 2.0) and [GSAP](https://gsap.com/licensing/) (its own free license). The `edge` voice uses the edge-tts package (LGPL 3.0 and MIT), which you install separately, and a Microsoft service: check the terms before publishing videos that earn money.

The factory runs on your computer and has no server of its own. See the [privacy policy](PRIVACY.md).
