# StockInsight 运行时镜像
# 基础：python:3.13-slim（与开发运行时 3.13.x 对齐）
FROM python:3.13-slim

# 时区（A股/港股交易时段相关日志可读）
ENV TZ=Asia/Shanghai
RUN ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone

# 中立化可能从宿主机继承下来的代理（127.0.0.1:7897 在容器内不可达，会让 pip 失败）。
# 运行时 server_fastapi.py 自身也会 pop 代理变量，这里只保证构建期 pip 直连。
ENV HTTP_PROXY= HTTPS_PROXY= http_proxy= https_proxy=

# akshare 等依赖在构建期可能需要编译（lxml 等），预装编译器；装完即可。
RUN apt-get update \
 && apt-get install -y --no-install-recommends gcc g++ \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 先装 Python 依赖以利用层缓存。
# 用国内 PyPI 镜像（默认 pypi.org 在本机被墙/极慢、常中断）；加重试与超时应对弱网。
ENV PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/
COPY requirements.txt .
RUN pip install --no-cache-dir --retries 10 --timeout 120 -r requirements.txt

# 复制应用源码（.dockerignore 已排除 data/、_pylibs/、.git、*.db、.env、user_data.json 等）
COPY . .

# 非 root 运行用户（uid 1000）
RUN useradd --create-home --uid 1000 --shell /bin/sh appuser \
 && mkdir -p /app/data \
 && chown -R appuser:appuser /app

# 健康探针：复用公开端点 /api/health
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD python -c "import sys,urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8090/api/health').status==200 else 1)"

COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

EXPOSE 8090
ENTRYPOINT ["/app/docker-entrypoint.sh"]
