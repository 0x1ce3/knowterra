# KnowTerra ECS 部署运维排障手册

适用环境：华为云 ECS（Ubuntu 24.04，1U1G）。本文记录线上真实遇到的 3 个部署问题与 2 个常见配置坑，均按「报错现象 → 根因定位 → 修复命令」组织。

> 约定：安装脚本 = `deploy/ecs/setup_ubuntu_ecs.sh`；服务名 = `knowterra.service`；配置文件 = `/etc/knowterra/knowterra.env`。

---

## 案例 1：重复执行安装脚本报 `Device or resource busy`（Swap 重复挂载）

**报错现象**

```text
swapon: /swapfile-knowterra: swapon failed: Device or resource busy
```

重复执行 `setup_ubuntu_ecs.sh` 时出现；`swapon --show` 显示该文件其实已经挂载。

**根因定位**

- 2048 MiB swap 经 `mkswap` 后带 4 KiB 头部，`swapon --show --bytes` 报告的可用量约 2147479552，略小于 2147483648。
- 旧脚本用 `active_swap < 2147483648` 判断，重复执行时仍判"未满足"，再次进入 swap 分支。
- 旧脚本用 `grep -Fxq` 整行匹配已挂载路径，若输出含前后空白则匹配失败，遂重复 `swapon` → busy。

排查命令：

```bash
swapon --show
swapon --show --bytes --noheadings --output SIZE
grep -n 'swap' /etc/fstab
```

**修复命令**

- 脚本已修复：阈值改为 `2147000000` 留出余量；并用 `awk -v file=... '$1 == file'` 按字段精确比对（自动忽略空白），重复运行 100% 幂等。
- 若已卡在 busy，手动应急（先卸载再挂载；若确认已挂载则无需重复启用）：

```bash
sudo swapoff /swapfile-knowterra
sudo swapon  /swapfile-knowterra
swapon --show
```

---

## 案例 2：访问首页报 `PermissionError: '/opt/knowterra/frontend/dist/index.html'`

**报错现象**

```text
PermissionError: [Errno 13] Permission denied: '/opt/knowterra/frontend/dist/index.html'
```

服务以 `knowterra` 系统用户运行，`curl http://127.0.0.1:8765/` 返回 500，`journalctl -u knowterra` 可见上述错误。

**根因定位**

- 预编译产物通过 Windows `scp` 上传，文件属主 / 权限默认仅 root 可读（如 `-rw------- root root`）。
- systemd 以非 root 的 `knowterra` 用户运行，无法读取首页文件。

排查命令：

```bash
ls -l /opt/knowterra/frontend/dist/index.html
sudo -u knowterra test -r /opt/knowterra/frontend/dist/index.html && echo readable || echo DENIED
```

**修复命令**

- 脚本已修复：校验 `frontend/dist` 存在后、启动服务前执行 `chmod -R a+rX`。
- 手动应急：

```bash
sudo chmod -R a+rX /opt/knowterra/frontend/dist
sudo systemctl restart knowterra.service
```

---

## 案例 3：pip 安装依赖极慢（约 15 kB/s）

**报错现象**

`pip install` 长时间卡在下载，速度约 15 kB/s；1U1G 机器易因超时安装失败。

**根因定位**

默认 PyPI 源在华为云 ECS 上跨境访问慢，未配置国内 / 内网镜像。

**修复命令**

- 脚本已支持透传 `PIP_INDEX_URL`（仅当已设置时生效，未设置则沿用 pip.conf / 官方 PyPI）。
- 使用华为云镜像执行安装（`sudo` 默认丢弃环境变量，需 `-E` 透传）：

```bash
sudo -E PIP_INDEX_URL=https://mirrors.huaweicloud.com/repository/pypi/simple \
    bash deploy/ecs/setup_ubuntu_ecs.sh
```

- 或在 root shell 内先导出后重跑安装逻辑：

```bash
export PIP_INDEX_URL=https://mirrors.huaweicloud.com/repository/pypi/simple
```

---

## 案例 4：环境变量误带 `< >` 尖括号，导致 OBS 桶名 / PostgreSQL URL 解析失败

**报错现象**

- 启动即报 `ValueError: Invalid OBS bucket name`，或数据库连接解析 / 认证失败、进程直接退出。
- `/api/status` 无法正常返回，或 `asset_storage_backend` / `database_backend` 与实际不符。

**根因定位**

配置时把文档占位符的尖括号一起写进了值，例如：

```text
KNOWTERRA_OBS_BUCKET=<my-bucket>
KNOWTERRA_DATABASE_URL=postgresql://knowterra:<password>@<host>:5432/knowterra
```

`< >` 只是文档占位标记，不是真实值。OBS 桶名有严格字符集校验，URL 中的 `< >` 也会破坏解析与 SSL 主机名校验。

**修复命令**

检查并清理尖括号（用编辑器删除 `< >`，仅保留真实值）：

```bash
sudo grep -nE '[<>]' /etc/knowterra/knowterra.env
# 修改后确认无残留占位符
sudo grep -nE 'REPLACE_|[<>]' /etc/knowterra/knowterra.env
```

修改后重启并复核状态接口：

```bash
sudo systemctl restart knowterra.service
curl -s http://127.0.0.1:8765/api/status | python3 -m json.tool
```

---

## 案例 5：Nginx 报 `a duplicate default server for 0.0.0.0:80`

**报错现象**

```text
nginx: [emerg] a duplicate default server for 0.0.0.0:80 in /etc/nginx/sites-enabled/xxx:2
```

`nginx -t` 失败，`systemctl reload nginx` 不生效。

**根因定位**

`/etc/nginx/sites-enabled/` 下同时存在默认站点（`default`）与自定义站点，二者 server 块都声明了 `listen 80 default_server;`；同一端口只允许一个 `default_server`。

排查命令：

```bash
sudo grep -Rn 'default_server' /etc/nginx/sites-enabled/
```

**修复命令**

二选一（推荐禁用默认站点）：

```bash
sudo rm -f /etc/nginx/sites-enabled/default
# 或：去掉自定义站点中的 default_server，仅保留 listen 80;
sudo nginx -t && sudo systemctl reload nginx
```

---

## 附：部署后快速验收

```bash
# 全栈健康巡检（见 scripts/cloud_healthcheck.py）
python3 scripts/cloud_healthcheck.py --url http://127.0.0.1:8765 --format markdown
# 服务状态
sudo systemctl status knowterra.service --no-pager
```