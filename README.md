# LITTORAL

基于浏览器的三维水域仿真工作台。打开页面即可切换实景、沙盘和极简视图，进行手动驾驶或导入模型生成的动作回放。

## 发布到 GitHub Pages

1. 创建一个名为 `littoral` 的仓库。使用 GitHub Free 的个人账户时，选择公开仓库。
2. 将本压缩包解压，把包含 `index.html` 的这一层内容全部提交到仓库的 `main` 分支。保留 `assets/`、`vendor/` 和 `.nojekyll`。可以使用 GitHub Desktop 完成提交和推送。
3. 在仓库的 **Settings → Pages** 中，选择 **Deploy from a branch → main → /(root) → Save**。发布完成后，从同一页的 **Visit site** 打开工作台。

若已有自己的 GitHub Pages 主页，把这些文件放在现有发布目录的 `littoral/` 子目录即可。已有首页继续使用原来的入口。此应用采用相对资源路径。

## 使用 Python 实验结果

网页的模型接口支持回放本地实验导出的 JSON。打开「模型接口 → 载入动作 JSON」，选择文件后点击「回放动作」。可从网页下载离线工作台，解压后在本地运行 `demo.py`，或用 `python serve.py --policy demo.py` 连接实时 Python 策略。运行环境和示例说明见离线包根目录的 README。

[GitHub Pages 发布设置](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
