#!/bin/sh
# /www/cgi-bin/vless-api
echo "Content-Type: application/json"
echo ""

INBOUND_FILE="/etc/sing-box/inbound.json"
USERS_FILE="/etc/sing-box/users.json"
IP_TAGS_FILE="/etc/sing-box/ip_tags.json"
XRAY_BIN="/tmp/xray-bin"
XRAY_CONFIG="/tmp/xray-config.json"
XRAY_API="127.0.0.1:10085"

if [ ! -f "$USERS_FILE" ]; then
    echo "{}" > "$USERS_FILE"
fi

if [ ! -f "$IP_TAGS_FILE" ]; then
    echo "{}" > "$IP_TAGS_FILE"
fi

if [ "$REQUEST_METHOD" = "POST" ]; then
    read -r POST_DATA
    ACTION=$(echo "$POST_DATA" | jq -r '.action')
else
    ACTION=$(echo "$QUERY_STRING" | awk -F'action=' '{print $2}' | awk -F'&' '{print $1}')
fi

is_xray_running() {
    [ -f "$XRAY_BIN" ] && pgrep -f "xray-bin" > /dev/null 2>&1
}

case "$ACTION" in
    "get_data")
        META_JSON=$(cat "$USERS_FILE")
        CURRENT_SNI=$(jq -r '.inbounds[0].tls.server_name' "$INBOUND_FILE")

        USERS_JSON=$(jq -c --slurpfile meta "$USERS_FILE" '
            [ .inbounds[0].users[] |
                . as $u |
                select($meta[0][$u.uuid] != null) |
                {"uuid": $u.uuid, "flow": $u.flow}
            ]
        ' "$INBOUND_FILE")

        IP_TAGS=$(awk '$4 != "*" { printf "\"%s\":\"%s\",", $3, $4 }' /tmp/dhcp.leases | sed 's/,$//')
        IP_TAGS="{${IP_TAGS}}"

        if is_xray_running; then
            ENGINE="xray"

            XRAY_STATS=$("$XRAY_BIN" api statsquery --server="$XRAY_API" 2>/dev/null || echo '{"stat":[]}')

            USER_STATS_JSON=$(echo "$XRAY_STATS" | jq -c '
                [ .stat[] | select(.name | startswith("user>>>")) | {
                    key: (
                        if (.name | endswith("downlink"))
                        then (.name | split(">>>")[1]) + "_down"
                        else (.name | split(">>>")[1]) + "_up"
                        end
                    ),
                    value: (.value // 0)
                }] | from_entries
            ' 2>/dev/null)
            [ -z "$USER_STATS_JSON" ] && USER_STATS_JSON="{}"

            TOTAL_DOWN=$(echo "$XRAY_STATS" | jq '[.stat[] | select(.name == "inbound>>>vless-in>>>traffic>>>downlink") | .value // 0] | add // 0' | tr -d '\n\r' )
            TOTAL_UP=$(echo "$XRAY_STATS" | jq '[.stat[] | select(.name == "inbound>>>vless-in>>>traffic>>>uplink") | .value // 0] | add // 0' | tr -d '\n\r' )
            [ "$TOTAL_DOWN" = "null" ] && TOTAL_DOWN=0
            [ "$TOTAL_UP" = "null" ] && TOTAL_UP=0
            XRAY_VER=$("$XRAY_BIN" version 2>/dev/null | head -1 | awk '{print $2}' | tr -d '\n\r')
            [ -z "$XRAY_VER" ] && XRAY_VER="unknown"

            STATS_JSON=$(jq -n \
                --argjson dl "$TOTAL_DOWN" \
                --argjson ul "$TOTAL_UP" \
                '{"connections":[], "downloadTotal": $dl, "uploadTotal": $ul, "memory": 0}')

            jq -n \
                --argjson users "$USERS_JSON" \
                --argjson meta "$META_JSON" \
                --argjson stats "$STATS_JSON" \
                --arg sni "$CURRENT_SNI" \
                --argjson ip_to_user "$IP_TAGS" \
                --arg engine "$ENGINE" \
                --arg engine_ver "$XRAY_VER" \
                --argjson user_stats "$USER_STATS_JSON" \
                '{
                    users: $users,
                    metadata: $meta,
                    stats: $stats,
                    sni: $sni,
                    ip_to_user: $ip_to_user,
                    engine: $engine,
                    engine_ver: $engine_ver,
                    user_stats: $user_stats
                }'
        else
            ENGINE="sing-box"
            SBVER=$(/usr/bin/sing-box version 2>/dev/null | head -1 | awk '{print $3}')
            STATS_JSON=$(curl -s --max-time 2 http://127.0.0.1:9090/connections || echo '{"connections":[]}')

            jq -n \
                --argjson users "$USERS_JSON" \
                --argjson meta "$META_JSON" \
                --argjson stats "$STATS_JSON" \
                --arg sni "$CURRENT_SNI" \
                --argjson ip_to_user "$IP_TAGS" \
                --arg engine "$ENGINE" \
                --arg engine_ver "${SBVER:-unknown}" \
                '{
                    users: $users,
                    metadata: $meta,
                    stats: $stats,
                    sni: $sni,
                    ip_to_user: $ip_to_user,
                    engine: $engine,
                    engine_ver: $engine_ver,
                    user_stats: {}
                }'
        fi
        ;;

    "reload_xray")
        if is_xray_running; then
            /etc/init.d/xray-vless reload
            echo "{\"success\": true, \"engine\": \"xray\"}"
        else
            /etc/init.d/sing-box-inbound restart >/dev/null 2>&1
            echo "{\"success\": true, \"engine\": \"sing-box\"}"
        fi
        ;;

    "add_user")
        NAME=$(echo "$POST_DATA" | jq -r '.name // "Новый Товарищ"')
        NEW_UUID=$(cat /proc/sys/kernel/random/uuid)
        
        jq --arg uuid "$NEW_UUID" '.inbounds[0].users += [{"uuid": $uuid, "flow": "xtls-rprx-vision"}]' "$INBOUND_FILE" > /tmp/inbound.tmp && mv /tmp/inbound.tmp "$INBOUND_FILE"
        jq --arg uuid "$NEW_UUID" --arg name "$NAME" '.[$uuid] = {"name": $name, "enabled": true}' "$USERS_FILE" > /tmp/users.tmp && mv /tmp/users.tmp "$USERS_FILE"
        
        if is_xray_running; then
            /etc/init.d/xray-vless reload >/dev/null 2>&1
        else
            /etc/init.d/sing-box-inbound restart >/dev/null 2>&1
        fi
        echo "{\"success\": true, \"uuid\": \"$NEW_UUID\"}"
        ;;

    "delete_user")
        DEL_UUID=$(echo "$POST_DATA" | jq -r '.uuid')
        jq --arg uuid "$DEL_UUID" '.inbounds[0].users |= map(select(.uuid != $uuid))' "$INBOUND_FILE" > /tmp/inbound.tmp && mv /tmp/inbound.tmp "$INBOUND_FILE"
        jq --arg uuid "$DEL_UUID" 'del(.[$uuid])' "$USERS_FILE" > /tmp/users.tmp && mv /tmp/users.tmp "$USERS_FILE"
        if is_xray_running; then
            /etc/init.d/xray-vless reload >/dev/null 2>&1
        else
            /etc/init.d/sing-box-inbound restart >/dev/null 2>&1
        fi
        echo "{\"success\": true}"
        ;;

    "toggle_user")
        TOGGLE_UUID=$(echo "$POST_DATA" | jq -r '.uuid')
        CURRENT_STATE=$(jq -r --arg uuid "$TOGGLE_UUID" '.[$uuid].enabled' "$USERS_FILE")
        if [ "$CURRENT_STATE" = "true" ]; then
            jq --arg uuid "$TOGGLE_UUID" '.inbounds[0].users |= map(select(.uuid != $uuid))' "$INBOUND_FILE" > /tmp/inbound.tmp && mv /tmp/inbound.tmp "$INBOUND_FILE"
            jq --arg uuid "$TOGGLE_UUID" '.[$uuid].enabled = false' "$USERS_FILE" > /tmp/users.tmp && mv /tmp/users.tmp "$USERS_FILE"
        else
            jq --arg uuid "$TOGGLE_UUID" '.inbounds[0].users += [{"uuid": $uuid, "flow": "xtls-rprx-vision"}]' "$INBOUND_FILE" > /tmp/inbound.tmp && mv /tmp/inbound.tmp "$INBOUND_FILE"
            jq --arg uuid "$TOGGLE_UUID" '.[$uuid].enabled = true' "$USERS_FILE" > /tmp/users.tmp && mv /tmp/users.tmp "$USERS_FILE"
        fi
        if is_xray_running; then
            /etc/init.d/xray-vless reload >/dev/null 2>&1
        else
            /etc/init.d/sing-box-inbound restart >/dev/null 2>&1
        fi
        echo "{\"success\": true}"
        ;;

    "rename_user")
        REN_UUID=$(echo "$POST_DATA" | jq -r '.uuid')
        NEW_NAME=$(echo "$POST_DATA" | jq -r '.name')
        jq --arg uuid "$REN_UUID" --arg name "$NEW_NAME" '.[$uuid].name = $name' "$USERS_FILE" > /tmp/users.tmp && mv /tmp/users.tmp "$USERS_FILE"
        if is_xray_running; then
            /etc/init.d/xray-vless reload >/dev/null 2>&1
        fi
        echo "{\"success\": true}"
        ;;

    "change_sni")
        NEW_SNI=$(echo "$POST_DATA" | jq -r '.sni')
        if [ -n "$NEW_SNI" ] && [ "$NEW_SNI" != "null" ]; then
            jq --arg sni "$NEW_SNI" '.inbounds[0].tls.server_name = $sni | .inbounds[0].tls.reality.handshake.server = $sni' "$INBOUND_FILE" > /tmp/inbound.tmp && mv /tmp/inbound.tmp "$INBOUND_FILE"
            if is_xray_running; then
                /etc/init.d/xray-vless reload >/dev/null 2>&1
            else
                /etc/init.d/sing-box-inbound restart >/dev/null 2>&1
            fi
            echo "{\"success\": true}"
        else
            echo "{\"error\": \"Invalid SNI\"}"
        fi
        ;;

    "panic")
        ADMIN_UUIDS=$(jq -r 'to_entries | map(select(.value.name | contains("Admin"))) | .[].key' "$USERS_FILE")
        if [ -n "$ADMIN_UUIDS" ]; then
            jq --arg au "$ADMIN_UUIDS" '.inbounds[0].users |= map(select(.uuid == $au))' "$INBOUND_FILE" > /tmp/inbound.tmp && mv /tmp/inbound.tmp "$INBOUND_FILE"
            jq 'map_values(if .name | contains("Admin") then . else .enabled = false end)' "$USERS_FILE" > /tmp/users.tmp && mv /tmp/users.tmp "$USERS_FILE"
            if is_xray_running; then
                /etc/init.d/xray-vless reload >/dev/null 2>&1
            else
                /etc/init.d/sing-box-inbound restart >/dev/null 2>&1
            fi
            echo "{\"success\": true}"
        else
            echo "{\"error\": \"Admin UUID not found\"}"
        fi
        ;;

    *)
        echo "{\"error\": \"Invalid action\"}"
        ;;
esac
