# Security

Found a vulnerability? Don't open a public issue. Use **Security > Report a vulnerability** in this repository.

## Before you use it

- Keys live only in `.env`, which is kept out of Git. If a key leaks, revoke it with the provider.
- Connecting YouTube saves an access key in `data/factory.db`, not encrypted. Don't share the `data/` folder. To cut the access, remove the app in your [Google account](https://myaccount.google.com/connections).
- The app and the API have no login. They only answer on your own computer and, if you set `FACTORY_ADDRESS`, on your private Tailscale network, where everyone in that network can use them. Don't expose them to the internet: requests through Tailscale Funnel are refused.
- Scenes are code written by AI. The factory checks that code and blocks internet access in the page that runs it. This lowers the risk but doesn't remove it.
- Set a spending limit in your provider account too.
