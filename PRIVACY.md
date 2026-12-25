# Privacy policy

Video Factory is a free, open source program that runs on your own computer. There is no Video Factory server, account, analytics or advertising. The people who maintain the code don't receive your data.

## Your Google and YouTube data

You only connect a YouTube channel if you want to publish from the factory. The connection uses a Google Cloud project that you create yourself.

**What it accesses:** the name of the YouTube channel you connect, and permission to upload to it. Google shows this permission as managing your YouTube videos, because it is the only one that covers uploading videos and captions.

**What it is used for:**
- showing which channel is connected;
- uploading the videos you choose, with their title, description, tags and captions;
- keeping the address of each published video.

It doesn't read your other videos, comments, messages or viewers, and it doesn't change or delete videos.

**Where it is stored:** the connection, the channel name and the addresses stay in the `data/` folder on your computer. That folder never goes to Git. The connection isn't encrypted there, so protect access to your computer.

**Who it is shared with:** only Google, to do what you asked. It isn't sold, sent to AI providers, or used for advertising or to train AI models.

Video Factory's use of information received from Google APIs follows the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. Uploads use YouTube API Services, under the [YouTube Terms of Service](https://www.youtube.com/t/terms) and the [Google Privacy Policy](https://policies.google.com/privacy).

## Other services

To make a video, the topic, the script and your channel's settings go to the services you choose for each part, such as Claude Code, Codex, OpenRouter, the Edge voice or Pexels. Satellite scenes download maps from NASA and GitHub, and museum scenes download pictures from the Cleveland Museum of Art: these services only see which place or object was asked for. Each one follows its own privacy policy.

If you connect Buffer to post on TikTok and Instagram, the finished videos, their texts and dates go to it. Its key stays in the `.env` file, and the names of the accounts stay in the `data/` folder.

## Removing your data

- In **Channels**, open **Publishing** and choose **Disconnect** to delete the connection from your computer.
- To cancel the permission at Google too, open [your Google account's connections](https://myaccount.google.com/permissions).
- To delete everything, delete the `data/` folder. Videos already on YouTube stay there until you delete them on YouTube.

## Questions

Open an [issue on GitHub](https://github.com/dedo-de-ouro/video-factory/issues). Don't include keys or personal data, because issues are public.
