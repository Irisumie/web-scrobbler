# YouTube 日文原创曲识别测试

2026-12-29 采集 128 个频道的 351 条公开视频。样本与已有的翻唱、现场和单条 MV 用例按视频 ID 去重。测试只读取保存在 [youtube-originals.json](./youtube-originals.json) 的公开元数据，不播放视频，不向音乐服务提交记录。

## 如何复测

在仓库根目录用 PowerShell 运行以下命令。

```powershell
$env:YOUTUBE_REPORT = '1'
node node_modules/vitest/vitest.mjs run tests/content/youtube.test.ts --maxWorkers=1 --minWorkers=1
```

测试分别开启、关闭日文标题顺序，模拟 YouTube 播放页，调用连接器和实际的歌手、歌名过滤器。只比较标题、频道这两个输入能得到的结果。两边各去除首尾空白并做 Unicode NFC 规范化，保留大小写、内部空格、标点。两个字段都完全一致才算整条正确。测试还会比对错例 ID 和错误字段，防止新错被其他修复抵消。

每条样本用 `https://www.youtube.com/watch?v=` 加上 `id` 可以找到原视频。标题和频道来自 YouTube 公开频道列表或 oEmbed。先按作者署名、发行资料和可确认的频道别名人工标注，再跑测试。部分样本的 `reference` 指向额外的核对来源。Vocaloid 及其他歌声合成曲按主制作人记，优先使用日文发行名。歌名去除能确认的声库说明和重复译名。真人合唱或混合署名不能仅凭 feat. 一并删掉。

## 固定样本复测

旧版为本轮改动前的本地 Chrome 构建。以下包括参与调试的样本。

| 日文顺序 | 分组 | 旧版双字段正确 | 修复后双字段正确 | 修复后歌手正确 | 修复后歌名正确 |
|---|---|---:|---:|---:|---:|
| 开 | 原创 MV | 129/181 | 176/181 | 178/181 | 177/181 |
| 开 | 歌声合成 | 59/170 | 165/170 | 165/170 | 169/170 |
| 关 | 原创 MV | 113/181 | 177/181 | 179/181 | 178/181 |
| 关 | 歌声合成 | 15/170 | 164/170 | 164/170 | 168/170 |

开启时总计由 188/351 提升至 341/351，关闭时由 128/351 提升至 341/351。两种设置下，旧版整条正确而修复后变错的样本均为 0。旧有的 166 条翻唱用例另行测试，不计入上表。

## 首次评估和回看错例后的区别

开发集 `development` 共 147 条。其余三批在各轮修订前分开标注，先记录当轮规则的首次得分，再查看错误并修订。下表均为歌手和歌名同时匹配的条数。各轮首次测试使用的代码不同。新歌手批次仍有部分已采集过的艺人。

| 分组 | 数量 | 开启时旧版 → 首测 → 最终 | 关闭时旧版 → 首测 → 最终 |
|---|---:|---:|---:|
| 首批验证 validation | 80 | 54 → 55 → 78 | 39 → 48 → 80 |
| 更多艺人 newArtists | 75 | 41 → 48 → 69 | 26 → 43 → 69 |
| 既有频道的其他作品 sameChannels | 49 | 29 → 43 → 49 | 22 → 40 → 47 |

最后一组每个频道各一条新作品。首次得分更能反映当时规则处理同频道新歌的能力。样本来自主动挑选的音乐频道，未按全站播放量或个人听歌频率随机抽样。最终复测的 97.2% 不能直接外推到其他视频。此处不衡量真实播放时的网络响应、个人正则、已保存的人工修正、Last.fm 匹配或提交成功率。

## 仍有分歧的样本

两种设置各有 10 条未完全匹配，其中 8 条相同。下列结果只使用标题和频道。简介能额外确认曲名时，单独的测试还覆盖了单曲发行标题和间隔空格。

| 作品 | 未匹配原因 |
|---|---|
| [KICK BACK](https://www.youtube.com/watch?v=M2cckDmNLMI) | 原题连写 KICKBACK，简介的单曲发行行可恢复空格 |
| [ウミユリ海底譚](https://www.youtube.com/watch?v=7JANm3jOb2k) | 频道同时使用ヨルシカ和 n-buna，原题缺制作人 |
| [melt bitter](https://www.youtube.com/watch?v=mwTmvdIeYnE) | 歌名后附艺人的罗马字名 |
| [平行線](https://www.youtube.com/watch?v=kKOkybfh9bE) | 艺人名前有宣传称号 |
| [雨とペトラ](https://www.youtube.com/watch?v=PdfdOhYVU40)、[花瓶に触れた](https://www.youtube.com/watch?v=1U7KFKO5GPo) | 频道同时使用須田景凪和バルーン |
| [からくりピエロ](https://www.youtube.com/watch?v=xxFkW3PCT5M) | 频道名与发行名的写法不同，另有未分隔的罗马字歌名 |
| [フリィダム ロリィタ](https://www.youtube.com/watch?v=teSQphExzBU) | 频道名前有全角 Ｐ |
| [ロビンソン](https://www.youtube.com/watch?v=51CH3dPaWXc)、[チェリー](https://www.youtube.com/watch?v=Eze6-eHmtJg) | 仅开启时出错。spitzclips 无法直接匹配日文艺名，有单曲发行简介时可确认顺序 |
| [わための子守唄](https://www.youtube.com/watch?v=lxx_nwm_8PU)、[スパイラル・メロディーズ](https://www.youtube.com/watch?v=yNw89sQOKas) | 仅关闭时出错。前后装饰文字或混合署名未能确认曲名顺序 |
