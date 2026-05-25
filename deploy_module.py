import paramiko
import os

import os
import paramiko

HOST = os.environ.get('ROUTER_HOST', '192.168.123.1')
PORT = int(os.environ.get('ROUTER_PORT', '22'))
USER = os.environ.get('ROUTER_USER', 'root')
PASS = os.environ.get('ROUTER_PASS', '64ihufoz')

BASE = os.path.dirname(os.path.abspath(__file__))

files = [
    ('vless-api.sh', '/www/cgi-bin/vless-api'),
    ('vless-manager.js', '/www/luci-static/resources/view/vless-manager.js'),
    ('luci-app-vless-manager.json', '/usr/share/luci/menu.d/luci-app-vless-manager.json'),
    ('acl-vless-manager.json', '/usr/share/rpcd/acl.d/luci-app-vless-manager.json'),
    ('xray-vless.init', '/etc/init.d/xray-vless'),
]

ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())

try:
    print(f"Connecting to {HOST}...")
    ssh.connect(HOST, PORT, USER, PASS, timeout=10)
    ssh.exec_command('mkdir -p /www/cgi-bin /www/luci-static/resources/view /usr/share/luci/menu.d /usr/share/rpcd/acl.d')

    for name, remote in files:
        local = os.path.join(BASE, name)
        print(f"Uploading {name}...")
        with open(local, 'r', encoding='utf-8') as f:
            content = f.read()
        stdin, stdout, _ = ssh.exec_command(f'cat > "{remote}"')
        stdin.write(content.encode('utf-8'))
        stdin.close()
        stdout.channel.recv_exit_status()

    ssh.exec_command('chmod +x /www/cgi-bin/vless-api /etc/init.d/xray-vless')
    ssh.exec_command('/etc/init.d/xray-vless enable')
    print("Done!")

except Exception as e:
    print(f"Deploy failed: {e}")
    exit(1)
finally:
    ssh.close()
