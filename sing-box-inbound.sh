#!/bin/sh /etc/rc.common

USE_PROCD=1
START=99

script=$(readlink "$initscript")
NAME="$(basename ${script:-$initscript})"
PROG="/usr/bin/sing-box"

start_service() {
	local enabled user group conffile workdir
	
	# We run independently of UCI config to avoid conflicts with podkop
	user="root"
	conffile="/etc/sing-box/inbound.json"
	workdir="/usr/share/sing-box-inbound"

	mkdir -p "$workdir"

	procd_open_instance "$NAME.main"
	procd_set_param command "$PROG" run -c "$conffile" -D "$workdir"

	procd_set_param user "$user"
	procd_set_param file "$conffile"
	procd_set_param stdout 1
	procd_set_param stderr 1
	procd_set_param respawn

	procd_close_instance
}
