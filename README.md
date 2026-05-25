# vless

> LuCI web-интерфейс для управления VLESS-подключениями на роутере OpenWrt

Когда роутер попадает в «белый список» провайдера — протокол VLESS поверх Reality позволяет обходить DPI-блокировки, потому что трафик выглядит как обычный HTTPS к легитимному сайту. Этот проект даёт удобную админку прямо в LuCI: добавлять ключи, смотреть статистику, вырубать подозрительных товарищей.

[![OpenWrt](https://img.shields.io/badge/OpenWrt-00B5E2?logo=openwrt&logoColor=fff)](https://openwrt.org)
[![LuCI](https://img.shields.io/badge/LuCI-JS-f90)](https://github.com/openwrt/luci)
[![Sing-Box](https://img.shields.io/badge/sing--box-1.11-red)](https://sing-box.sagernet.org)
[![Xray](https://img.shields.io/badge/Xray-core-00d4aa)](https://xtls.github.io)

![](https://img.shields.io/badge/status-stable-brightgreen)
![](https://img.shields.io/badge/license-MIT-blue)

---

## Возможности

- Dashboard с графиками трафика (Chart.js)
- Поименный список подключений по UUID
- Привязка IP → hostname из DHCP-lease
- Добавление / удаление / отключение пользователей
- Смена SNI маскировки на лету
- Panic mode — отключить всех, кроме Admin
- Автообновление раз в 2 секунды
- Два движка: Xray (основной) ↔ sing-box (фолбек)

## Файлы

| Файл                          | Куда на роутере                    | Зачем                  |
| ----------------------------- | ---------------------------------- | ---------------------- |
| `vless-manager.js`            | `/www/luci-static/resources/view/` | LuCI-виджет            |
| `vless-api.sh`                | `/www/cgi-bin/`                    | CGI API                |
| `inbound.json`                | `/etc/sing-box/`                   | Конфиг входящего VLESS |
| `luci-app-vless-manager.json` | `/usr/share/luci/menu.d/`          | Пункт меню             |
| `acl-vless-manager.json`      | `/usr/share/rpcd/acl.d/`           | ACL                    |
| `sing-box-inbound.sh`         | `/etc/init.d/`                     | Init-скрипт sing-box   |
| `xray-vless.init`             | `/etc/init.d/xray-vless`           | Init-скрипт Xray       |
| `deploy_module.py`            | —                                  | Деплой на роутер       |

## Зависимости

```
opkg update
opkg install sing-box jq curl luci-base coreutils-nohup
```

## Быстрый старт

```bash
pip install paramiko
export ROUTER_PASS="ваш_пароль"
python deploy_module.py
```

После деплоя открой LuCI → Admin → VPN → **VLESS Управление**.

### Вручную

```bash
ssh root@192.168.123.1

mkdir -p /www/cgi-bin /www/luci-static/resources/view \
  /usr/share/luci/menu.d /usr/share/rpcd/acl.d \
  /etc/sing-box /usr/share/sing-box-inbound

# скопировать файлы (SFTP или через cat)
# ...

chmod +x /www/cgi-bin/vless-api /etc/init.d/sing-box-inbound /etc/init.d/xray-vless
/etc/init.d/sing-box-inbound enable && /etc/init.d/sing-box-inbound start
```

## Архитектура

```
┌─────────────────────┐
│   LuCI (браузер)    │  ← vless-manager.js
├─────────────────────┤
│  uhttpd + CGI       │  ← vless-api.sh
├─────────┬───────────┤
│  Xray   │  sing-box │
│ (осн.)  │ (фолбек)  │
├─────────┴───────────┤
│  inbound.json       │  ← общий конфиг
│  users.json         │  ← имена пользователей
│  dhcp.leases        │  ← привязка IP
└─────────────────────┘
```

**Xray-режим**: скачивает бинарник в `/tmp`, генерирует конфиг из `inbound.json`, статистика через gRPC Stats API.

**Sing-box-режим**: читает `inbound.json` напрямую, статистика через Clash API (127.0.0.1:9090).

## API

CGI эндпоинт: `POST /cgi-bin/vless-api`

| Action        | Описание                                       |
| ------------- | ---------------------------------------------- |
| `get_data`    | Получить список пользователей, статистику, SNI |
| `add_user`    | Добавить нового товарища                       |
| `delete_user` | Удалить пользователя по UUID                   |
| `toggle_user` | Вкл/выкл пользователя                          |
| `rename_user` | Переименовать                                  |
| `change_sni`  | Сменить SNI                                    |
| `reload_xray` | Перечитать конфиг                              |
| `panic`       | Оставить только Admin                          |

## Безопасность

Пароль root'а в `deploy_module.py` задаётся через переменную окружения `ROUTER_PASS` — не хардкодь его.

---

<p align="center">
  <sub>Сделано для себя. OpenWrt + VLESS + LuCI.</sub>
</p>
