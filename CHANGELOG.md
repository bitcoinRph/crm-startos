# Changelog

## [1.24.1](https://github.com/bitcoinRph/crm-startos/compare/v1.24.0...v1.24.1) (2026-12-28)


### Fixes

* **startos:** build the package with start-sdk 5.0.1 (1.24.0:1) ([#94](https://github.com/bitcoinRph/crm-startos/issues/94)) ([e355857](https://github.com/bitcoinRph/crm-startos/commit/e355857c79fa3bc35141f2f57e49e7f5901dc569))
* **startos:** keep only the current version in current.ts so publishing reads 1.24.0:1 ([#95](https://github.com/bitcoinRph/crm-startos/issues/95)) ([7982bbe](https://github.com/bitcoinRph/crm-startos/commit/7982bbe002218218f414b5ccf70dafc48afe3fa6))


### Documentation

* stop importing AGENTS.md into every cloud session ([#92](https://github.com/bitcoinRph/crm-startos/issues/92)) ([9a11975](https://github.com/bitcoinRph/crm-startos/commit/9a11975aca738807c81103964182eac0dab31161))

## [1.24.0](https://github.com/bitcoinRph/crm-startos/compare/v1.23.1...v1.24.0) (2026-12-16)


### Features

* **agent:** run requested research on the requester's Codex connection and stop wasted background runs ([#78](https://github.com/bitcoinRph/crm-startos/issues/78)) ([ee86315](https://github.com/bitcoinRph/crm-startos/commit/ee86315d8fdffec5a61ae0315774fef94ae9bd89))
* **api:** MCP create tools accept an idempotency key, and agents can archive and restore records ([#82](https://github.com/bitcoinRph/crm-startos/issues/82)) ([dbe3656](https://github.com/bitcoinRph/crm-startos/commit/dbe3656f7cced3e3a4a4419d6e5a0f08dd11470d))
* **api:** search ignores accents ([#86](https://github.com/bitcoinRph/crm-startos/issues/86)) ([699eef1](https://github.com/bitcoinRph/crm-startos/commit/699eef147235a6c8ab3e3153be461a5b2d33af9b))
* one workspace time zone for months and due dates ([#79](https://github.com/bitcoinRph/crm-startos/issues/79)) ([9f824fa](https://github.com/bitcoinRph/crm-startos/commit/9f824fab965328e532945f6c086ba801fd4da6d2))


### Fixes

* a task due today is not overdue, and CSV import updates the close date of a closed deal ([#81](https://github.com/bitcoinRph/crm-startos/issues/81)) ([68e2851](https://github.com/bitcoinRph/crm-startos/commit/68e28518fd782c7f30d365d01297d7c4299fc971))
* **agent:** code decides primary evidence, and identity matching needs whole names ([#83](https://github.com/bitcoinRph/crm-startos/issues/83)) ([9756a86](https://github.com/bitcoinRph/crm-startos/commit/9756a860b421913c98bcc7c4a112a2471ab3b966))
* **agent:** retry a failed research turn after a short backoff, and start the sales worker at once ([#84](https://github.com/bitcoinRph/crm-startos/issues/84)) ([38d00c2](https://github.com/bitcoinRph/crm-startos/commit/38d00c2d6b52b397ba275c6e629fdb12c75641c9))
* **api:** CSV import keeps real close dates and undo restores a deal's frozen rate ([#77](https://github.com/bitcoinRph/crm-startos/issues/77)) ([b9fc9a0](https://github.com/bitcoinRph/crm-startos/commit/b9fc9a0c206dba217af23821f47afb2ed4895656))
* **api:** mail links subdomains to the parent company, keeps info@ senders, and a duplicate create returns a conflict ([#80](https://github.com/bitcoinRph/crm-startos/issues/80)) ([e655336](https://github.com/bitcoinRph/crm-startos/commit/e6553362283984dacd69f41b79815ad458e83c1b))
* **api:** MCP rejects unknown arguments and stops sending UI-only data to agents ([#75](https://github.com/bitcoinRph/crm-startos/issues/75)) ([23f1925](https://github.com/bitcoinRph/crm-startos/commit/23f1925e4d04739e47e87dced0602232e069a1f8))
* **api:** search finds full names, ignores wildcards, uses trigram indexes ([#73](https://github.com/bitcoinRph/crm-startos/issues/73)) ([181d100](https://github.com/bitcoinRph/crm-startos/commit/181d100b3333c84f1183e9789f57dd28e9ad5150))
* **api:** stable list paging and new leads never land on archived records ([#74](https://github.com/bitcoinRph/crm-startos/issues/74)) ([4657341](https://github.com/bitcoinRph/crm-startos/commit/46573414a7a4bee9cd61005881561855630caa19))


### Performance

* **app:** load record sheets on demand and stop re-checking the workspace on every prefetch ([#76](https://github.com/bitcoinRph/crm-startos/issues/76)) ([441e787](https://github.com/bitcoinRph/crm-startos/commit/441e7872316341c177679aa3db755c247b78cdab))
* **app:** reuse server-fetched users and load drag-and-drop only where it is used ([#85](https://github.com/bitcoinRph/crm-startos/issues/85)) ([b87bfa3](https://github.com/bitcoinRph/crm-startos/commit/b87bfa31524c195ea22cf250f2c77bf7e44f1e98))

## [1.23.1](https://github.com/bitcoinRph/crm-startos/compare/v1.23.0...v1.23.1) (2026-12-06)


### Fixes

* **agent:** log start-up and telemetry lines to stderr and lint console calls ([#64](https://github.com/bitcoinRph/crm-startos/issues/64)) ([7d3e288](https://github.com/bitcoinRph/crm-startos/commit/7d3e288b12d5d535692297af2411c1deaaf29f3b))

## [1.23.0](https://github.com/bitcoinRph/crm-startos/compare/v1.22.1...v1.23.0) (2026-10-24)


### Features

* record every record change with its actor and let a person undo it ([#57](https://github.com/bitcoinRph/crm-startos/issues/57)) ([e8df87f](https://github.com/bitcoinRph/crm-startos/commit/e8df87f715f61116fd6212dfdf4b3d0424542870))

## [1.22.1](https://github.com/bitcoinRph/crm-startos/compare/v1.22.0...v1.22.1) (2026-10-24)


### Fixes

* reach every REST route, fix the sales review queue, StartOS 1.22.1:0 ([#55](https://github.com/bitcoinRph/crm-startos/issues/55)) ([96e5fab](https://github.com/bitcoinRph/crm-startos/commit/96e5fab7da062a0b5cb3310dc951c9576956a057))

## [1.22.0](https://github.com/bitcoinRph/crm-startos/compare/v1.21.0...v1.22.0) (2026-10-24)


### Features

* Freehold AI CRM, REST API on StartOS, faster start (1.21.0:0) ([#51](https://github.com/bitcoinRph/crm-startos/issues/51)) ([534919b](https://github.com/bitcoinRph/crm-startos/commit/534919b773c144b5906b291528462a894e1d13d0))

## [1.21.0](https://github.com/bitcoinRph/crm-startos/compare/v1.20.1...v1.21.0) (2026-10-24)


### Features

* **sales:** review queue, proposal rejection and board column totals ([#48](https://github.com/bitcoinRph/crm-startos/issues/48)) ([52d6e22](https://github.com/bitcoinRph/crm-startos/commit/52d6e22bf15504e50781a520a0e5daf308f0eb2d))

## [1.20.1](https://github.com/bitcoinRph/crm-startos/compare/v1.20.0...v1.20.1) (2026-10-24)


### Fixes

* **app:** make the deal board, sales proposals and CSV import usable by reps and agents ([#46](https://github.com/bitcoinRph/crm-startos/issues/46)) ([6a4ab4d](https://github.com/bitcoinRph/crm-startos/commit/6a4ab4dc1d597ac370036002aaa6e7844fe626eb))

## [1.20.0](https://github.com/bitcoinRph/crm-startos/compare/v1.19.0...v1.20.0) (2026-10-24)


### Features

* **agent:** approval pause before Slack posts ([#40](https://github.com/bitcoinRph/crm-startos/issues/40)) ([a9ddfe3](https://github.com/bitcoinRph/crm-startos/commit/a9ddfe3adfcee1a32627302f1207313b0c42c456))
* **api:** audit log of every API key call ([#42](https://github.com/bitcoinRph/crm-startos/issues/42)) ([694fb66](https://github.com/bitcoinRph/crm-startos/commit/694fb662257e5ac38771c323810b4e8263ad5267))
* **api:** CSV export and import for companies, contacts and deals ([#43](https://github.com/bitcoinRph/crm-startos/issues/43)) ([239b17a](https://github.com/bitcoinRph/crm-startos/commit/239b17a7aeca247b7fa3f77b916f32514f129079))
* **api:** inbound intake endpoint for leads ([#39](https://github.com/bitcoinRph/crm-startos/issues/39)) ([5eb5a1f](https://github.com/bitcoinRph/crm-startos/commit/5eb5a1f13722eefe0f4e2a581cdec3706bbae277))
* **api:** weighted forecast on the dashboard ([#34](https://github.com/bitcoinRph/crm-startos/issues/34)) ([0931a1d](https://github.com/bitcoinRph/crm-startos/commit/0931a1d0d91cf84bda12a21ec32342a7143fdf6f))
* **app:** deal board view ([#37](https://github.com/bitcoinRph/crm-startos/issues/37)) ([16fb212](https://github.com/bitcoinRph/crm-startos/commit/16fb212d0843dbcc57a06decd2b4640278ff2417))
* **app:** saved views on the deals list ([#29](https://github.com/bitcoinRph/crm-startos/issues/29)) ([af22d8f](https://github.com/bitcoinRph/crm-startos/commit/af22d8f45213e047391ca9824aa90bee66462410))
* **auth:** rate-limit each API key ([#36](https://github.com/bitcoinRph/crm-startos/issues/36)) ([434048b](https://github.com/bitcoinRph/crm-startos/commit/434048bddd44c7aa9c8c292d2f09b7ba3c9fc1fb))
* **db:** keep pictures on the server's own volume ([#38](https://github.com/bitcoinRph/crm-startos/issues/38)) ([1591185](https://github.com/bitcoinRph/crm-startos/commit/159118579f999cae82943b54746861ff012e02ea))


### Fixes

* **api:** leave archived deals out of the dashboard totals ([#26](https://github.com/bitcoinRph/crm-startos/issues/26)) ([719a8a3](https://github.com/bitcoinRph/crm-startos/commit/719a8a35e84164dc354c482efcea37aa90fb0301))
* **api:** only a workspace owner or admin can purge records ([#31](https://github.com/bitcoinRph/crm-startos/issues/31)) ([8c6db9a](https://github.com/bitcoinRph/crm-startos/commit/8c6db9a5ef349258eece7ee9d876aabf442338fa))
* **api:** parse the tracking collector body with Zod ([#32](https://github.com/bitcoinRph/crm-startos/issues/32)) ([c2987b9](https://github.com/bitcoinRph/crm-startos/commit/c2987b9d2e044e0e4efd694774a9df6b42e1d136))
* **api:** stop the model catalog reaching the AI Gateway in LOCAL mode ([#28](https://github.com/bitcoinRph/crm-startos/issues/28)) ([e77f40c](https://github.com/bitcoinRph/crm-startos/commit/e77f40c34b9952239d5b5d5d4c26ce3928bac698))
* **db:** pin safeFetch to the address it checked ([#33](https://github.com/bitcoinRph/crm-startos/issues/33)) ([99941c0](https://github.com/bitcoinRph/crm-startos/commit/99941c04189322daa87cc2887d3be7607e1e3b98))
* **startos:** run the CRM processes as a non-root user ([#41](https://github.com/bitcoinRph/crm-startos/issues/41)) ([18ee72d](https://github.com/bitcoinRph/crm-startos/commit/18ee72d99b076595edf5fc7e9bcca65bef0c9032))
* **startos:** use approved symmetric icon in package 1.19.0:1 ([#24](https://github.com/bitcoinRph/crm-startos/issues/24)) ([4b158fb](https://github.com/bitcoinRph/crm-startos/commit/4b158fb537886962657ffec79e867062c6aad84f))


### Documentation

* correct sentences that disagree with the code ([#27](https://github.com/bitcoinRph/crm-startos/issues/27)) ([bd7adfb](https://github.com/bitcoinRph/crm-startos/commit/bd7adfbbf4089c9ef1c661ec456f6e1b15968a0e))
* decision proposals for the enterprise plan ([#35](https://github.com/bitcoinRph/crm-startos/issues/35)) ([427956a](https://github.com/bitcoinRph/crm-startos/commit/427956a9d45d390d37e1c9feb9c7a23af1f073cc))
* **startos:** a repeatable backup and restore drill ([#30](https://github.com/bitcoinRph/crm-startos/issues/30)) ([97964ee](https://github.com/bitcoinRph/crm-startos/commit/97964ee09313de4ffc93cfa3df70e798e24f1543))

## [1.19.0](https://github.com/bitcoinRph/crm-startos/compare/v1.18.0...v1.19.0) (2026-10-23)


### Features

* **api:** add trustworthy customer lookup and follow-ups with Freehold package icon ([#20](https://github.com/bitcoinRph/crm-startos/issues/20)) ([245cc02](https://github.com/bitcoinRph/crm-startos/commit/245cc0282b6f3ef8162dac291694f41db1426cb7))

## [1.18.0](https://github.com/bitcoinRph/crm-startos/compare/v1.17.1...v1.18.0) (2026-10-02)


### Features

* **crm:** per-user Codex sign-in, Codex models and an in-CRM sales worker ([2c1dcdb](https://github.com/bitcoinRph/crm-startos/commit/2c1dcdb03827153ef536a45e69ace5e27717ad75))

## [1.17.1](https://github.com/bitcoinRph/crm-startos/compare/v1.17.0...v1.17.1) (2026-09-23)


### Fixes

* **agent:** materialize bounded task retirement candidates ([a41f2cb](https://github.com/bitcoinRph/crm-startos/commit/a41f2cb1f8f9a9dfe249a6248eab4118a320d9be))
* **crm:** secure key management and restore sales request recovery ([f35d5b6](https://github.com/bitcoinRph/crm-startos/commit/f35d5b65fcc317edb14ce5c08ab03f8c61705106))

## [1.17.0](https://github.com/bitcoinRph/crm-startos/compare/v1.16.0...v1.17.0) (2026-09-22)


### Features

* **api:** give every API key a profile and enforce it on each call ([356cbae](https://github.com/bitcoinRph/crm-startos/commit/356cbae740e6dbad760ec1bf8ffee8a28dac316c))
* **api:** record which key requested and proposed every sales change, name the producer, and close a request over MCP ([108c366](https://github.com/bitcoinRph/crm-startos/commit/108c366a021c69bddd83b7ef4e555ef28f89d9fb))
* **app:** choose a key's access when creating it and show it in the table ([e4c2e2b](https://github.com/bitcoinRph/crm-startos/commit/e4c2e2bf7b97116a358acea06838859a15a92ea6))
* **app:** put sales proposals in the navigation with shared components, and retire the research gate route ([2a1e73f](https://github.com/bitcoinRph/crm-startos/commit/2a1e73fd34cbefb879a6930b7cdfd941f72aec88))
* **crm:** add local-first inference and sales proposal review ([e4651d8](https://github.com/bitcoinRph/crm-startos/commit/e4651d815f83f97cfdb6b1d4703d6e3fdcd4ae3d))
* **startos:** declare Ollama as the local inference dependency and resolve its bridge address ([e389f40](https://github.com/bitcoinRph/crm-startos/commit/e389f402b4e11e70e1efb5da9efab2575dcb99d8))


### Fixes

* **startos:** back up the PostgreSQL data directory at its real path ([c99be2c](https://github.com/bitcoinRph/crm-startos/commit/c99be2c2021a45060e79428bb6de82001d26597c))


### Refactors

* **agent:** one inference config with a verified Ollama version list, and local mode denies the chat ([4a5e4e2](https://github.com/bitcoinRph/crm-startos/commit/4a5e4e2e784711cedc20f8e15c2edcb1e6f253e7))
* **api:** keep the permission schema private to the profiles module ([a812eea](https://github.com/bitcoinRph/crm-startos/commit/a812eea030822880328d1785a184ee8cd5d04385))


### Documentation

* **crm:** add the review of PR [#8](https://github.com/bitcoinRph/crm-startos/issues/8) with findings and change plan ([19b343e](https://github.com/bitcoinRph/crm-startos/commit/19b343e8055fc0bc3e576f553ea4559b10b614e2))
* **crm:** agent integration guide, StartOS smoke script and a mocked-Ollama extraction test ([6cbd673](https://github.com/bitcoinRph/crm-startos/commit/6cbd6731f636f428b46f4db25287d9ef6ab09db9))

## [1.16.0](https://github.com/bitcoinRph/crm-startos/compare/v1.15.3...v1.16.0) (2026-09-20)


### Features

* **agent:** apply sourced facts to empty fields automatically ([#112](https://github.com/bitcoinRph/crm-startos/issues/112)) ([0342c8e](https://github.com/bitcoinRph/crm-startos/commit/0342c8ee62561c8df1db16644c2b049617c908a0))
* **agent:** bound agent builder retries and improve chat scrolling ([#89](https://github.com/bitcoinRph/crm-startos/issues/89)) ([7780f81](https://github.com/bitcoinRph/crm-startos/commit/7780f81a219813fcf54e6b5dd612a7d40e31d32b))
* **agent:** CMP-1 add sandboxed builder and runner runtimes ([#60](https://github.com/bitcoinRph/crm-startos/issues/60)) ([d033dbf](https://github.com/bitcoinRph/crm-startos/commit/d033dbf0a0bc966499454a402219b65130b6397a))
* **agent:** read people from Context.dev instead of RapidAPI (CMP-86) ([#158](https://github.com/bitcoinRph/crm-startos/issues/158)) ([7b9288b](https://github.com/bitcoinRph/crm-startos/commit/7b9288b024f870fe5cb48b642255ebca645c261b))
* **agent:** scope field backfill tasks to records missing values ([#163](https://github.com/bitcoinRph/crm-startos/issues/163)) ([3be7bbd](https://github.com/bitcoinRph/crm-startos/commit/3be7bbd69fe8b814ee2599a29b33e73f02a66245))
* **agent:** stop suggesting a URL that already matches the field ([#120](https://github.com/bitcoinRph/crm-startos/issues/120)) ([ed43055](https://github.com/bitcoinRph/crm-startos/commit/ed43055be2885a2de29f16374b07b3e077cace22))
* **api:** add microsoft sign-in and outlook mailbox sync ([#73](https://github.com/bitcoinRph/crm-startos/issues/73)) ([2a0062f](https://github.com/bitcoinRph/crm-startos/commit/2a0062fb76ffdaa5bbbb3848a5573b8b53cd0036))
* **api:** enhance email domain handling with machine address detection ([70d7e84](https://github.com/bitcoinRph/crm-startos/commit/70d7e84b6532a45fae8cdf98e73aa3f19ff39fbb))
* **api:** enhance onboarding and research key handling ([f1d1332](https://github.com/bitcoinRph/crm-startos/commit/f1d133213042573672fc0a1d819290221eb686a1))
* **api:** implement Context.dev key verification and enhance capabil… ([d42a04e](https://github.com/bitcoinRph/crm-startos/commit/d42a04ec0d2a3d1d35839e8958ad01e12e8f0de0))
* **api:** implement Context.dev key verification and enhance capabilities handling ([5ca4eae](https://github.com/bitcoinRph/crm-startos/commit/5ca4eae9871615bfbffededaceeca2a9e4598348))
* **api:** implement delete functionality for companies, contacts, an… ([96bf31b](https://github.com/bitcoinRph/crm-startos/commit/96bf31b72d0c8d8931d124e8670e2fc02601f830))
* **api:** implement delete functionality for companies, contacts, and deals ([4457f73](https://github.com/bitcoinRph/crm-startos/commit/4457f7348a222ef32d34dedb74c75202c50a01a1))
* **app:** add dashboard and overview components for enhanced user experience ([181bd28](https://github.com/bitcoinRph/crm-startos/commit/181bd28b016c1abacaeec3cf3581e76011af6152))
* **app:** CMP-12 review agent drafts before deployment ([#63](https://github.com/bitcoinRph/crm-startos/issues/63)) ([51a4a11](https://github.com/bitcoinRph/crm-startos/commit/51a4a118432863980c88dc0f7c0d9e56aa4462ae))
* **app:** CMP-46 add the private agent builder workspace ([#62](https://github.com/bitcoinRph/crm-startos/issues/62)) ([f64c88f](https://github.com/bitcoinRph/crm-startos/commit/f64c88fe9d3e1a72e67e630f01817f75cfddaedd))
* **app:** CMP-47 add inline composer context ([57336ab](https://github.com/bitcoinRph/crm-startos/commit/57336abc2cc5d599aa1467bae0345482ac3de1d5))
* **app:** copy the tracking snippet for the selected install method ([#128](https://github.com/bitcoinRph/crm-startos/issues/128)) ([30e0137](https://github.com/bitcoinRph/crm-startos/commit/30e01377781559375c3a58ada50b63016dea7d57))
* **app:** search company dropdowns instead of scrolling them ([#125](https://github.com/bitcoinRph/crm-startos/issues/125)) ([3b558a8](https://github.com/bitcoinRph/crm-startos/commit/3b558a82155d556aa4ff2860121ddf314e2ae88c))
* **brand-mapping:** introduce fillable function and enhance brand update logic ([aad5945](https://github.com/bitcoinRph/crm-startos/commit/aad59457baca4d99fcb0e693e86623c593fccae7))
* **db:** add peek script for inspecting database contents ([#110](https://github.com/bitcoinRph/crm-startos/issues/110)) ([acae8ec](https://github.com/bitcoinRph/crm-startos/commit/acae8ec1ab29851ec66a8a1e8e89672bef6e7eca))
* **db:** CMP-1 persist durable custom agents ([#67](https://github.com/bitcoinRph/crm-startos/issues/67)) ([4e79f83](https://github.com/bitcoinRph/crm-startos/commit/4e79f837dba6654806a1d3f99632ec34343a2b6d))
* edit a deployed agent, and show what Slack actually granted (CMP-77) ([#109](https://github.com/bitcoinRph/crm-startos/issues/109)) ([76b443a](https://github.com/bitcoinRph/crm-startos/commit/76b443ae4fe2567c5c5e51465a82db5faa1f3e62))
* enrichment queue widget (CMP-92) ([#159](https://github.com/bitcoinRph/crm-startos/issues/159)) ([5e11482](https://github.com/bitcoinRph/crm-startos/commit/5e11482bee237d94a6eca8dfecbe6e7850df9c7a))
* **landing:** enhance agent section and footer for improved layout and user engagement ([ad4ceaa](https://github.com/bitcoinRph/crm-startos/commit/ad4ceaa9abec8eb5a829a2c6d8553614441e3519))
* page the enrichment queue (CMP-92) ([#160](https://github.com/bitcoinRph/crm-startos/issues/160)) ([8c1abb1](https://github.com/bitcoinRph/crm-startos/commit/8c1abb14f4a60e0f9232914958869acccd610f71))
* **proxy:** implement marketing flag for landing page visibility ([81a36d6](https://github.com/bitcoinRph/crm-startos/commit/81a36d66da79564a01a68af43c8639bfd676bdfd))
* **seo-audit:** add SEO audit skill and related resources ([f266040](https://github.com/bitcoinRph/crm-startos/commit/f266040348e91c689170be5d459fe8a9dbf5df64))
* **startos:** package the CRM for StartOS with password sign-in and an MCP endpoint ([cecb422](https://github.com/bitcoinRph/crm-startos/commit/cecb42264124e8511070251c282111750acb8428))
* **startos:** package the CRM for StartOS with password sign-in and an MCP endpoint ([0f93129](https://github.com/bitcoinRph/crm-startos/commit/0f93129621096bfaa8bb87d33a3bc19476a5c6c7))
* **startos:** publish the .s9pk to a GitHub Release and cut 380 MB from the image ([3f59851](https://github.com/bitcoinRph/crm-startos/commit/3f59851148a338d95deb7a63bc4fcc8cbf13f078))
* **tracking:** add website tracking with form capture and attribution ([e050ff9](https://github.com/bitcoinRph/crm-startos/commit/e050ff9cd62897880da6cceebe765d51aef8f723))
* **tracking:** support installing the tracking tag via Google Tag Manager ([#124](https://github.com/bitcoinRph/crm-startos/issues/124)) ([2d8129c](https://github.com/bitcoinRph/crm-startos/commit/2d8129ccdd75ca2630289f4bf0cacd04505150b3))
* **turbo:** update test dependencies and document workspace behavior ([6d2e6e4](https://github.com/bitcoinRph/crm-startos/commit/6d2e6e445c0618fb73f30f161767f52b647064b3))


### Fixes

* **agent:** declare granted write actions in draft access summary ([#93](https://github.com/bitcoinRph/crm-startos/issues/93)) ([ad4f9f3](https://github.com/bitcoinRph/crm-startos/commit/ad4f9f31c81fd6bdad89abb6adb5a208d51c19ed))
* **agent:** fill blank fields on the dispatch tick instead of sign-in ([#117](https://github.com/bitcoinRph/crm-startos/issues/117)) ([9660952](https://github.com/bitcoinRph/crm-startos/commit/96609529f9f7be27441a88267a05e9a6c8f9c23c))
* **agent:** let the assistant chat read the deal list it is told to use (CMP-77) ([#139](https://github.com/bitcoinRph/crm-startos/issues/139)) ([e86a0fb](https://github.com/bitcoinRph/crm-startos/commit/e86a0fbe4076ec3ead43f9ab24c3ac805070819a))
* **api:** serve openapi.json and bundle swagger deps in function build ([#166](https://github.com/bitcoinRph/crm-startos/issues/166)) ([7ea4f37](https://github.com/bitcoinRph/crm-startos/commit/7ea4f37cd65e93d62d3977e08a0df476b3aa4479))
* **api:** warn when the deployed schema does not match schema.prisma ([#88](https://github.com/bitcoinRph/crm-startos/issues/88)) ([f445c68](https://github.com/bitcoinRph/crm-startos/commit/f445c68a815ad1635498591daa494d18d9508ccf))
* **app:** CMP-47 consolidate agent builder presentation ([#64](https://github.com/bitcoinRph/crm-startos/issues/64)) ([1809d27](https://github.com/bitcoinRph/crm-startos/commit/1809d277c31f64b2ea3dd44615175b47bcbbda34))
* **app:** generate route types before type checking ([03d4069](https://github.com/bitcoinRph/crm-startos/commit/03d406976cc0a15601b53516a3041c27606489ed))
* **app:** move chat beneath overview in icon rail ([#83](https://github.com/bitcoinRph/crm-startos/issues/83)) ([b63497d](https://github.com/bitcoinRph/crm-startos/commit/b63497d07c5c33d119b9d759c81341e422afd8cd))
* **app:** prevent url param collision between fields sheet and table filter ([#175](https://github.com/bitcoinRph/crm-startos/issues/175)) ([1cebe1e](https://github.com/bitcoinRph/crm-startos/commit/1cebe1e5b3087007c4eac8b18add38ff9e8dd69b))
* **app:** render agent transcript chronologically with anchored tool results ([#92](https://github.com/bitcoinRph/crm-startos/issues/92)) ([0e68e45](https://github.com/bitcoinRph/crm-startos/commit/0e68e45909182c875ea58ba18fb89d9a87032e11))
* **app:** show select field values in record tables ([#133](https://github.com/bitcoinRph/crm-startos/issues/133)) ([1d89b43](https://github.com/bitcoinRph/crm-startos/commit/1d89b43e2d0ad376970be09f9446f1903203ec09))
* **ci:** fall back to the pushed commit when release-please reports no sha ([d1efd97](https://github.com/bitcoinRph/crm-startos/commit/d1efd9730570730fc569d124f2c74559d47fe790))
* **ci:** make a release one pull request instead of two ([206c746](https://github.com/bitcoinRph/crm-startos/commit/206c7461e75ee4827960ec07a02843d107514f20))
* **ci:** make the release guard reject only genuinely untagged pull requests ([#105](https://github.com/bitcoinRph/crm-startos/issues/105)) ([815a832](https://github.com/bitcoinRph/crm-startos/commit/815a832fbefe4c96ad15cee1679be116e590e132))
* **ci:** ship releases by opening a pull request into release ([#114](https://github.com/bitcoinRph/crm-startos/issues/114)) ([924060b](https://github.com/bitcoinRph/crm-startos/commit/924060bac114d7fba6681c6b1b2f38de19f36440))
* **ci:** stop the auto-titler downgrading a release ([8a1e390](https://github.com/bitcoinRph/crm-startos/commit/8a1e3901ec5e6eeca13b0b0af4c3edbc0e57736d))
* **ci:** tag releases automatically and keep previews off the production schema ([#82](https://github.com/bitcoinRph/crm-startos/issues/82)) ([6078a84](https://github.com/bitcoinRph/crm-startos/commit/6078a84b4fa435914f77601dc2c6e67c28de4bc3))
* **deps:** declare the runtime dependencies, fix the order-dependent auth spec, build once per change ([#4](https://github.com/bitcoinRph/crm-startos/issues/4)) ([5864a05](https://github.com/bitcoinRph/crm-startos/commit/5864a05a409dd70d5b84980205c10b7c015e288e))
* **docker:** actually remove the build-only packages, and ship it as 1.15.3:1 ([d765735](https://github.com/bitcoinRph/crm-startos/commit/d76573592f75d0559b0a14ad5fb34590aae4a915))
* **docker:** delete bun's install cache, without which the cleanup frees nothing ([3c60e43](https://github.com/bitcoinRph/crm-startos/commit/3c60e43b7ebe7be362b464d550a75dda3b102a8d))
* **docker:** match the build-only packages in either bun layout ([b6f9cd5](https://github.com/bitcoinRph/crm-startos/commit/b6f9cd5f6a2b0a616c7e5a58331c9d7551b72174))
* **proxy:** refine redirect logic for sign-in path ([73875f0](https://github.com/bitcoinRph/crm-startos/commit/73875f0cc22852a035a4f832beb3ced6d111decd))
* **proxy:** update redirect logic for signed-out users ([8871e49](https://github.com/bitcoinRph/crm-startos/commit/8871e49d153db694933537a6ac28219d7761478b))
* stop a finished enrichment reading as failed ([#173](https://github.com/bitcoinRph/crm-startos/issues/173)) ([2946580](https://github.com/bitcoinRph/crm-startos/commit/2946580afdd43419ce08165a0d55ba9d084c554e))
* unblock the test suite and actually install the git hooks (CMP-83) ([#152](https://github.com/bitcoinRph/crm-startos/issues/152)) ([652135b](https://github.com/bitcoinRph/crm-startos/commit/652135be27e9c3e22c06e4d6cfb47746f5c6c9c1))


### Performance

* **docker:** drop 380 MB of build-only packages from the image ([18865c9](https://github.com/bitcoinRph/crm-startos/commit/18865c9a2331a97110369ffe3ef2924aa6b7c49e))


### Refactors

* **api:** enhance deletion logic and activity stamp handling ([68f6014](https://github.com/bitcoinRph/crm-startos/commit/68f6014eeb68b3fe863fd81e7cb266e2a309d4d0))
* **api:** improve email normalization and enhance record deletion handling ([277afef](https://github.com/bitcoinRph/crm-startos/commit/277afef311bd0aa3f48443046052d588c912d673))
* **api:** update record deletion tests and enhance agent task handling ([82694a6](https://github.com/bitcoinRph/crm-startos/commit/82694a6c4a3b9774e672207e9ca9f413c96dd9fe))
* **app:** CMP-59 harden CRM UI foundations ([#61](https://github.com/bitcoinRph/crm-startos/issues/61)) ([d8123e6](https://github.com/bitcoinRph/crm-startos/commit/d8123e6dd6a02986d0a9211c68dfaa110cdc0901))
* clear anti-slop type assertions and conditional object spreads (CMP-81) ([#146](https://github.com/bitcoinRph/crm-startos/issues/146)) ([bfd4dad](https://github.com/bitcoinRph/crm-startos/commit/bfd4dadfd1df44566676902a2477bfa112ca1413))
* **landing:** remove unused Link imports from agent and capabili… ([e2a5a7f](https://github.com/bitcoinRph/crm-startos/commit/e2a5a7fc8dd42bdb210e4b1ea851ebde46195392))
* **landing:** remove unused Link imports from agent and capabilities sections ([66213dd](https://github.com/bitcoinRph/crm-startos/commit/66213dd2dec88954a831771ccb087f78ce7d7e20))
* **landing:** replace Link components with divs for improved layout consistency ([79749f5](https://github.com/bitcoinRph/crm-startos/commit/79749f5e0f760a7d8ceacac6a02e5c30e1d9d2e1))
* parse every remaining I/O boundary into a domain type (CMP-82) ([#151](https://github.com/bitcoinRph/crm-startos/issues/151)) ([3fb9922](https://github.com/bitcoinRph/crm-startos/commit/3fb9922b63aae5e97518d6712037e70b21899a76))
* **proxy:** streamline onboarding and research gate handling ([a189eab](https://github.com/bitcoinRph/crm-startos/commit/a189eab99a74e574ca95df8648d58c9109bad0e1))
* **proxy:** streamline onboarding and research gate handling ([14cb932](https://github.com/bitcoinRph/crm-startos/commit/14cb93285600164f61834126098ad7d507141f82))


### Documentation

* **api:** explain runtime openapi document and vendoring rules ([#170](https://github.com/bitcoinRph/crm-startos/issues/170)) ([630f2c9](https://github.com/bitcoinRph/crm-startos/commit/630f2c9f375b5ae084ed708d21bcdb563c774a4f))
* **env:** document landing page behavior based on IS_MARKETING flag ([bde4fd5](https://github.com/bitcoinRph/crm-startos/commit/bde4fd55aeb848f3fb7b4ee207f12c5bf37c7866))
* **env:** update .env.example and api.md to clarify marketing flag usage ([34900ae](https://github.com/bitcoinRph/crm-startos/commit/34900ae78faa490f0bbe6fc8d9a2fc742f7dd959))
* propose an i18n layer ([#143](https://github.com/bitcoinRph/crm-startos/issues/143)) ([64440c6](https://github.com/bitcoinRph/crm-startos/commit/64440c6827394af69659a1d0205574a6726868a8))
* **README:** add stars badge for project visibility ([4dd7e90](https://github.com/bitcoinRph/crm-startos/commit/4dd7e90632d98911c5a4531848ef6bdf9626eb19))
* **README:** align images for better presentation in the README ([a075794](https://github.com/bitcoinRph/crm-startos/commit/a075794975b2beef2cdab16cf11e38b5d0bd3423))
* **README:** remove duplicate stars badge and improve project visibility ([96173a1](https://github.com/bitcoinRph/crm-startos/commit/96173a1ebb6f37167cac443a4f508ef7f15433cb))
* **README:** update stars badge positioning for improved visibility ([b48268e](https://github.com/bitcoinRph/crm-startos/commit/b48268e18cf93686006a7d57ee31918fb41c8ecb))
* **startos:** tell the operator about agent web reads and plaintext tokens ([f0b6d58](https://github.com/bitcoinRph/crm-startos/commit/f0b6d58a58bc6f99113dd97e35f451f085c2bbdb))

## [1.15.3](https://github.com/trycompai/crm/compare/v1.15.2...v1.15.3) (2026-08-21)


### Fixes

* **app:** prevent url param collision between fields sheet and table filter ([#175](https://github.com/trycompai/crm/issues/175)) ([1cebe1e](https://github.com/trycompai/crm/commit/1cebe1e5b3087007c4eac8b18add38ff9e8dd69b))
* stop a finished enrichment reading as failed ([#173](https://github.com/trycompai/crm/issues/173)) ([2946580](https://github.com/trycompai/crm/commit/2946580afdd43419ce08165a0d55ba9d084c554e))

## [1.15.2](https://github.com/trycompai/crm/compare/v1.15.1...v1.15.2) (2026-08-20)


### Documentation

* **api:** explain runtime openapi document and vendoring rules ([#170](https://github.com/trycompai/crm/issues/170)) ([630f2c9](https://github.com/trycompai/crm/commit/630f2c9f375b5ae084ed708d21bcdb563c774a4f))

## [1.15.1](https://github.com/trycompai/crm/compare/v1.15.0...v1.15.1) (2026-08-20)


### Fixes

* **api:** serve openapi.json and bundle swagger deps in function build ([#166](https://github.com/trycompai/crm/issues/166)) ([7ea4f37](https://github.com/trycompai/crm/commit/7ea4f37cd65e93d62d3977e08a0df476b3aa4479))

## [1.15.0](https://github.com/trycompai/crm/compare/v1.14.0...v1.15.0) (2026-08-20)


### Features

* **agent:** scope field backfill tasks to records missing values ([#163](https://github.com/trycompai/crm/issues/163)) ([3be7bbd](https://github.com/trycompai/crm/commit/3be7bbd69fe8b814ee2599a29b33e73f02a66245))

## [1.14.0](https://github.com/trycompai/crm/compare/v1.13.0...v1.14.0) (2026-08-18)


### Features

* **agent:** read people from Context.dev instead of RapidAPI (CMP-86) ([#158](https://github.com/trycompai/crm/issues/158)) ([7b9288b](https://github.com/trycompai/crm/commit/7b9288b024f870fe5cb48b642255ebca645c261b))
* enrichment queue widget (CMP-92) ([#159](https://github.com/trycompai/crm/issues/159)) ([5e11482](https://github.com/trycompai/crm/commit/5e11482bee237d94a6eca8dfecbe6e7850df9c7a))
* page the enrichment queue (CMP-92) ([#160](https://github.com/trycompai/crm/issues/160)) ([8c1abb1](https://github.com/trycompai/crm/commit/8c1abb14f4a60e0f9232914958869acccd610f71))


### Fixes

* unblock the test suite and actually install the git hooks (CMP-83) ([#152](https://github.com/trycompai/crm/issues/152)) ([652135b](https://github.com/trycompai/crm/commit/652135be27e9c3e22c06e4d6cfb47746f5c6c9c1))


### Refactors

* clear anti-slop type assertions and conditional object spreads (CMP-81) ([#146](https://github.com/trycompai/crm/issues/146)) ([bfd4dad](https://github.com/trycompai/crm/commit/bfd4dadfd1df44566676902a2477bfa112ca1413))
* parse every remaining I/O boundary into a domain type (CMP-82) ([#151](https://github.com/trycompai/crm/issues/151)) ([3fb9922](https://github.com/trycompai/crm/commit/3fb9922b63aae5e97518d6712037e70b21899a76))


### Documentation

* propose an i18n layer ([#143](https://github.com/trycompai/crm/issues/143)) ([64440c6](https://github.com/trycompai/crm/commit/64440c6827394af69659a1d0205574a6726868a8))

## [1.13.0](https://github.com/trycompai/crm/compare/v1.12.0...v1.13.0) (2026-08-12)


### Features

* **app:** search company dropdowns instead of scrolling them ([#125](https://github.com/trycompai/crm/issues/125)) ([3b558a8](https://github.com/trycompai/crm/commit/3b558a82155d556aa4ff2860121ddf314e2ae88c))


### Fixes

* **agent:** let the assistant chat read the deal list it is told to use (CMP-77) ([#139](https://github.com/trycompai/crm/issues/139)) ([e86a0fb](https://github.com/trycompai/crm/commit/e86a0fbe4076ec3ead43f9ab24c3ac805070819a))
* **app:** show select field values in record tables ([#133](https://github.com/trycompai/crm/issues/133)) ([1d89b43](https://github.com/trycompai/crm/commit/1d89b43e2d0ad376970be09f9446f1903203ec09))

## [1.12.0](https://github.com/trycompai/crm/compare/v1.11.0...v1.12.0) (2026-08-11)


### Features

* edit a deployed agent, and show what Slack actually granted (CMP-77) ([#109](https://github.com/trycompai/crm/issues/109)) ([76b443a](https://github.com/trycompai/crm/commit/76b443ae4fe2567c5c5e51465a82db5faa1f3e62))

## [1.11.0](https://github.com/trycompai/crm/compare/v1.10.0...v1.11.0) (2026-08-11)


### Features

* **app:** copy the tracking snippet for the selected install method ([#128](https://github.com/trycompai/crm/issues/128)) ([30e0137](https://github.com/trycompai/crm/commit/30e01377781559375c3a58ada50b63016dea7d57))

## [1.10.0](https://github.com/trycompai/crm/compare/v1.9.0...v1.10.0) (2026-08-11)


### Features

* **tracking:** support installing the tracking tag via Google Tag Manager ([#124](https://github.com/trycompai/crm/issues/124)) ([2d8129c](https://github.com/trycompai/crm/commit/2d8129ccdd75ca2630289f4bf0cacd04505150b3))

## [1.9.0](https://github.com/trycompai/crm/compare/v1.8.2...v1.9.0) (2026-08-11)


### Features

* **agent:** stop suggesting a URL that already matches the field ([#120](https://github.com/trycompai/crm/issues/120)) ([ed43055](https://github.com/trycompai/crm/commit/ed43055be2885a2de29f16374b07b3e077cace22))

## [1.8.2](https://github.com/trycompai/crm/compare/v1.8.1...v1.8.2) (2026-08-11)


### Fixes

* **agent:** fill blank fields on the dispatch tick instead of sign-in ([#117](https://github.com/trycompai/crm/issues/117)) ([9660952](https://github.com/trycompai/crm/commit/96609529f9f7be27441a88267a05e9a6c8f9c23c))

## [1.8.1](https://github.com/trycompai/crm/compare/v1.8.0...v1.8.1) (2026-08-11)


### Fixes

* **ci:** ship releases by opening a pull request into release ([#114](https://github.com/trycompai/crm/issues/114)) ([924060b](https://github.com/trycompai/crm/commit/924060bac114d7fba6681c6b1b2f38de19f36440))

## [1.8.0](https://github.com/trycompai/crm/compare/v1.7.0...v1.8.0) (2026-08-11)


### Features

* **agent:** apply sourced facts to empty fields automatically ([#112](https://github.com/trycompai/crm/issues/112)) ([0342c8e](https://github.com/trycompai/crm/commit/0342c8ee62561c8df1db16644c2b049617c908a0))

## [1.7.0](https://github.com/trycompai/crm/compare/v1.6.1...v1.7.0) (2026-08-11)


### Features

* **db:** add peek script for inspecting database contents ([#110](https://github.com/trycompai/crm/issues/110)) ([acae8ec](https://github.com/trycompai/crm/commit/acae8ec1ab29851ec66a8a1e8e89672bef6e7eca))

## [1.6.1](https://github.com/trycompai/crm/compare/v1.6.0...v1.6.1) (2026-08-11)


### Fixes

* **ci:** fall back to the pushed commit when release-please reports no sha ([d1efd97](https://github.com/trycompai/crm/commit/d1efd9730570730fc569d124f2c74559d47fe790))
* **ci:** make a release one pull request instead of two ([206c746](https://github.com/trycompai/crm/commit/206c7461e75ee4827960ec07a02843d107514f20))

## [1.6.0](https://github.com/trycompai/crm/compare/v1.5.1...v1.6.0) (2026-08-11)


### Features

* **tracking:** add website tracking with form capture and attribution ([e050ff9](https://github.com/trycompai/crm/commit/e050ff9cd62897880da6cceebe765d51aef8f723))


### Fixes

* **ci:** make the release guard reject only genuinely untagged pull requests ([#105](https://github.com/trycompai/crm/issues/105)) ([815a832](https://github.com/trycompai/crm/commit/815a832fbefe4c96ad15cee1679be116e590e132))
* **ci:** stop the auto-titler downgrading a release ([8a1e390](https://github.com/trycompai/crm/commit/8a1e3901ec5e6eeca13b0b0af4c3edbc0e57736d))

## [1.5.1](https://github.com/trycompai/crm/compare/v1.5.0...v1.5.1) (2026-08-08)


### Fixes

* **api:** warn when the deployed schema does not match schema.prisma ([#88](https://github.com/trycompai/crm/issues/88)) ([f445c68](https://github.com/trycompai/crm/commit/f445c68a815ad1635498591daa494d18d9508ccf))

## [1.5.0](https://github.com/trycompai/crm/compare/v1.4.0...v1.5.0) (2026-08-08)


### Features

* **agent:** bound agent builder retries and improve chat scrolling ([#89](https://github.com/trycompai/crm/issues/89)) ([7780f81](https://github.com/trycompai/crm/commit/7780f81a219813fcf54e6b5dd612a7d40e31d32b))


### Fixes

* **agent:** declare granted write actions in draft access summary ([#93](https://github.com/trycompai/crm/issues/93)) ([ad4f9f3](https://github.com/trycompai/crm/commit/ad4f9f31c81fd6bdad89abb6adb5a208d51c19ed))
* **app:** render agent transcript chronologically with anchored tool results ([#92](https://github.com/trycompai/crm/issues/92)) ([0e68e45](https://github.com/trycompai/crm/commit/0e68e45909182c875ea58ba18fb89d9a87032e11))

## [1.4.0](https://github.com/trycompai/crm/compare/v1.3.0...v1.4.0) (2026-08-07)


### Features

* **agent:** CMP-1 add sandboxed builder and runner runtimes ([#60](https://github.com/trycompai/crm/issues/60)) ([d033dbf](https://github.com/trycompai/crm/commit/d033dbf0a0bc966499454a402219b65130b6397a))
* **app:** CMP-12 review agent drafts before deployment ([#63](https://github.com/trycompai/crm/issues/63)) ([51a4a11](https://github.com/trycompai/crm/commit/51a4a118432863980c88dc0f7c0d9e56aa4462ae))
* **app:** CMP-46 add the private agent builder workspace ([#62](https://github.com/trycompai/crm/issues/62)) ([f64c88f](https://github.com/trycompai/crm/commit/f64c88fe9d3e1a72e67e630f01817f75cfddaedd))
* **app:** CMP-47 add inline composer context ([57336ab](https://github.com/trycompai/crm/commit/57336abc2cc5d599aa1467bae0345482ac3de1d5))
* **db:** CMP-1 persist durable custom agents ([#67](https://github.com/trycompai/crm/issues/67)) ([4e79f83](https://github.com/trycompai/crm/commit/4e79f837dba6654806a1d3f99632ec34343a2b6d))


### Fixes

* **app:** CMP-47 consolidate agent builder presentation ([#64](https://github.com/trycompai/crm/issues/64)) ([1809d27](https://github.com/trycompai/crm/commit/1809d277c31f64b2ea3dd44615175b47bcbbda34))
* **app:** move chat beneath overview in icon rail ([#83](https://github.com/trycompai/crm/issues/83)) ([b63497d](https://github.com/trycompai/crm/commit/b63497d07c5c33d119b9d759c81341e422afd8cd))
* **ci:** tag releases automatically and keep previews off the production schema ([#82](https://github.com/trycompai/crm/issues/82)) ([6078a84](https://github.com/trycompai/crm/commit/6078a84b4fa435914f77601dc2c6e67c28de4bc3))


### Refactors

* **app:** CMP-59 harden CRM UI foundations ([#61](https://github.com/trycompai/crm/issues/61)) ([d8123e6](https://github.com/trycompai/crm/commit/d8123e6dd6a02986d0a9211c68dfaa110cdc0901))

## [1.3.0](https://github.com/trycompai/crm/compare/v1.2.0...v1.3.0) (2026-08-07)


### Features

* **api:** add microsoft sign-in and outlook mailbox sync ([#73](https://github.com/trycompai/crm/issues/73)) ([2a0062f](https://github.com/trycompai/crm/commit/2a0062fb76ffdaa5bbbb3848a5573b8b53cd0036))
* **api:** enhance email domain handling with machine address detection ([70d7e84](https://github.com/trycompai/crm/commit/70d7e84b6532a45fae8cdf98e73aa3f19ff39fbb))
* **api:** enhance onboarding and research key handling ([f1d1332](https://github.com/trycompai/crm/commit/f1d133213042573672fc0a1d819290221eb686a1))
* **api:** implement Context.dev key verification and enhance capabil… ([d42a04e](https://github.com/trycompai/crm/commit/d42a04ec0d2a3d1d35839e8958ad01e12e8f0de0))
* **api:** implement Context.dev key verification and enhance capabilities handling ([5ca4eae](https://github.com/trycompai/crm/commit/5ca4eae9871615bfbffededaceeca2a9e4598348))
* **api:** implement delete functionality for companies, contacts, an… ([96bf31b](https://github.com/trycompai/crm/commit/96bf31b72d0c8d8931d124e8670e2fc02601f830))
* **api:** implement delete functionality for companies, contacts, and deals ([4457f73](https://github.com/trycompai/crm/commit/4457f7348a222ef32d34dedb74c75202c50a01a1))
* **app:** add dashboard and overview components for enhanced user experience ([181bd28](https://github.com/trycompai/crm/commit/181bd28b016c1abacaeec3cf3581e76011af6152))
* **brand-mapping:** introduce fillable function and enhance brand update logic ([aad5945](https://github.com/trycompai/crm/commit/aad59457baca4d99fcb0e693e86623c593fccae7))
* **landing:** enhance agent section and footer for improved layout and user engagement ([ad4ceaa](https://github.com/trycompai/crm/commit/ad4ceaa9abec8eb5a829a2c6d8553614441e3519))
* **proxy:** implement marketing flag for landing page visibility ([81a36d6](https://github.com/trycompai/crm/commit/81a36d66da79564a01a68af43c8639bfd676bdfd))
* **seo-audit:** add SEO audit skill and related resources ([f266040](https://github.com/trycompai/crm/commit/f266040348e91c689170be5d459fe8a9dbf5df64))
* **turbo:** update test dependencies and document workspace behavior ([6d2e6e4](https://github.com/trycompai/crm/commit/6d2e6e445c0618fb73f30f161767f52b647064b3))


### Fixes

* **app:** generate route types before type checking ([03d4069](https://github.com/trycompai/crm/commit/03d406976cc0a15601b53516a3041c27606489ed))
* **proxy:** refine redirect logic for sign-in path ([73875f0](https://github.com/trycompai/crm/commit/73875f0cc22852a035a4f832beb3ced6d111decd))
* **proxy:** update redirect logic for signed-out users ([8871e49](https://github.com/trycompai/crm/commit/8871e49d153db694933537a6ac28219d7761478b))


### Refactors

* **api:** enhance deletion logic and activity stamp handling ([68f6014](https://github.com/trycompai/crm/commit/68f6014eeb68b3fe863fd81e7cb266e2a309d4d0))
* **api:** improve email normalization and enhance record deletion handling ([277afef](https://github.com/trycompai/crm/commit/277afef311bd0aa3f48443046052d588c912d673))
* **api:** update record deletion tests and enhance agent task handling ([82694a6](https://github.com/trycompai/crm/commit/82694a6c4a3b9774e672207e9ca9f413c96dd9fe))
* **landing:** remove unused Link imports from agent and capabili… ([e2a5a7f](https://github.com/trycompai/crm/commit/e2a5a7fc8dd42bdb210e4b1ea851ebde46195392))
* **landing:** remove unused Link imports from agent and capabilities sections ([66213dd](https://github.com/trycompai/crm/commit/66213dd2dec88954a831771ccb087f78ce7d7e20))
* **landing:** replace Link components with divs for improved layout consistency ([79749f5](https://github.com/trycompai/crm/commit/79749f5e0f760a7d8ceacac6a02e5c30e1d9d2e1))
* **proxy:** streamline onboarding and research gate handling ([a189eab](https://github.com/trycompai/crm/commit/a189eab99a74e574ca95df8648d58c9109bad0e1))
* **proxy:** streamline onboarding and research gate handling ([14cb932](https://github.com/trycompai/crm/commit/14cb93285600164f61834126098ad7d507141f82))


### Documentation

* **env:** document landing page behavior based on IS_MARKETING flag ([bde4fd5](https://github.com/trycompai/crm/commit/bde4fd55aeb848f3fb7b4ee207f12c5bf37c7866))
* **env:** update .env.example and api.md to clarify marketing flag usage ([34900ae](https://github.com/trycompai/crm/commit/34900ae78faa490f0bbe6fc8d9a2fc742f7dd959))
* **README:** add stars badge for project visibility ([4dd7e90](https://github.com/trycompai/crm/commit/4dd7e90632d98911c5a4531848ef6bdf9626eb19))
* **README:** align images for better presentation in the README ([a075794](https://github.com/trycompai/crm/commit/a075794975b2beef2cdab16cf11e38b5d0bd3423))
* **README:** remove duplicate stars badge and improve project visibility ([96173a1](https://github.com/trycompai/crm/commit/96173a1ebb6f37167cac443a4f508ef7f15433cb))
* **README:** update stars badge positioning for improved visibility ([b48268e](https://github.com/trycompai/crm/commit/b48268e18cf93686006a7d57ee31918fb41c8ecb))

## [1.2.0](https://github.com/trycompai/crm/compare/v1.1.0...v1.2.0) (2026-08-07)


### Features

* **api:** add microsoft sign-in and outlook mailbox sync ([#73](https://github.com/trycompai/crm/issues/73)) ([2a0062f](https://github.com/trycompai/crm/commit/2a0062fb76ffdaa5bbbb3848a5573b8b53cd0036))

## [1.1.0](https://github.com/trycompai/crm/compare/v1.0.0...v1.1.0) (2026-08-06)


### Features

* **api:** enhance email domain handling with machine address detection ([70d7e84](https://github.com/trycompai/crm/commit/70d7e84b6532a45fae8cdf98e73aa3f19ff39fbb))
* **api:** enhance onboarding and research key handling ([f1d1332](https://github.com/trycompai/crm/commit/f1d133213042573672fc0a1d819290221eb686a1))
* **api:** implement Context.dev key verification and enhance capabil… ([d42a04e](https://github.com/trycompai/crm/commit/d42a04ec0d2a3d1d35839e8958ad01e12e8f0de0))
* **api:** implement Context.dev key verification and enhance capabilities handling ([5ca4eae](https://github.com/trycompai/crm/commit/5ca4eae9871615bfbffededaceeca2a9e4598348))
* **api:** implement delete functionality for companies, contacts, an… ([96bf31b](https://github.com/trycompai/crm/commit/96bf31b72d0c8d8931d124e8670e2fc02601f830))
* **api:** implement delete functionality for companies, contacts, and deals ([4457f73](https://github.com/trycompai/crm/commit/4457f7348a222ef32d34dedb74c75202c50a01a1))
* **app:** add dashboard and overview components for enhanced user experience ([181bd28](https://github.com/trycompai/crm/commit/181bd28b016c1abacaeec3cf3581e76011af6152))
* **landing:** enhance agent section and footer for improved layout and user engagement ([ad4ceaa](https://github.com/trycompai/crm/commit/ad4ceaa9abec8eb5a829a2c6d8553614441e3519))
* **proxy:** implement marketing flag for landing page visibility ([81a36d6](https://github.com/trycompai/crm/commit/81a36d66da79564a01a68af43c8639bfd676bdfd))
* **seo-audit:** add SEO audit skill and related resources ([f266040](https://github.com/trycompai/crm/commit/f266040348e91c689170be5d459fe8a9dbf5df64))
* **turbo:** update test dependencies and document workspace behavior ([6d2e6e4](https://github.com/trycompai/crm/commit/6d2e6e445c0618fb73f30f161767f52b647064b3))


### Fixes

* **app:** generate route types before type checking ([03d4069](https://github.com/trycompai/crm/commit/03d406976cc0a15601b53516a3041c27606489ed))
* **proxy:** refine redirect logic for sign-in path ([73875f0](https://github.com/trycompai/crm/commit/73875f0cc22852a035a4f832beb3ced6d111decd))
* **proxy:** update redirect logic for signed-out users ([8871e49](https://github.com/trycompai/crm/commit/8871e49d153db694933537a6ac28219d7761478b))


### Refactors

* **api:** enhance deletion logic and activity stamp handling ([68f6014](https://github.com/trycompai/crm/commit/68f6014eeb68b3fe863fd81e7cb266e2a309d4d0))
* **api:** improve email normalization and enhance record deletion handling ([277afef](https://github.com/trycompai/crm/commit/277afef311bd0aa3f48443046052d588c912d673))
* **api:** update record deletion tests and enhance agent task handling ([82694a6](https://github.com/trycompai/crm/commit/82694a6c4a3b9774e672207e9ca9f413c96dd9fe))
* **landing:** remove unused Link imports from agent and capabili… ([e2a5a7f](https://github.com/trycompai/crm/commit/e2a5a7fc8dd42bdb210e4b1ea851ebde46195392))
* **landing:** remove unused Link imports from agent and capabilities sections ([66213dd](https://github.com/trycompai/crm/commit/66213dd2dec88954a831771ccb087f78ce7d7e20))
* **landing:** replace Link components with divs for improved layout consistency ([79749f5](https://github.com/trycompai/crm/commit/79749f5e0f760a7d8ceacac6a02e5c30e1d9d2e1))
* **proxy:** streamline onboarding and research gate handling ([a189eab](https://github.com/trycompai/crm/commit/a189eab99a74e574ca95df8648d58c9109bad0e1))
* **proxy:** streamline onboarding and research gate handling ([14cb932](https://github.com/trycompai/crm/commit/14cb93285600164f61834126098ad7d507141f82))


### Documentation

* **env:** document landing page behavior based on IS_MARKETING flag ([bde4fd5](https://github.com/trycompai/crm/commit/bde4fd55aeb848f3fb7b4ee207f12c5bf37c7866))
* **env:** update .env.example and api.md to clarify marketing flag usage ([34900ae](https://github.com/trycompai/crm/commit/34900ae78faa490f0bbe6fc8d9a2fc742f7dd959))
* **README:** add stars badge for project visibility ([4dd7e90](https://github.com/trycompai/crm/commit/4dd7e90632d98911c5a4531848ef6bdf9626eb19))
* **README:** align images for better presentation in the README ([a075794](https://github.com/trycompai/crm/commit/a075794975b2beef2cdab16cf11e38b5d0bd3423))
* **README:** remove duplicate stars badge and improve project visibility ([96173a1](https://github.com/trycompai/crm/commit/96173a1ebb6f37167cac443a4f508ef7f15433cb))
* **README:** update stars badge positioning for improved visibility ([b48268e](https://github.com/trycompai/crm/commit/b48268e18cf93686006a7d57ee31918fb41c8ecb))

## 1.0.0 (2026-08-03)


### Features

* **brand-mapping:** introduce fillable function and enhance brand update logic ([aad5945](https://github.com/trycompai/crm/commit/aad59457baca4d99fcb0e693e86623c593fccae7))
