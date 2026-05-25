'use strict';
'require view';
'require fs';
'require ui';
'require dom';
'require rpc';

return view.extend({
    timer: null,
    autoRefresh: true,
    seenConnections: {},
    ipStats: {},
    ipToUser: {},
    geoCache: {},

    chartInstance: null,
    chartLabels: [],
    chartDataDown: [],
    chartDataUp: [],
    lastTotalDown: null,
    lastTotalUp: null,

    load: function() {
        return fetch('/cgi-bin/vless-api?action=get_data')
            .then(function(res) { return res.json(); });
    },

    apiCall: function(action, data) {
        return fetch('/cgi-bin/vless-api', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign({ action: action }, data))
        }).then(function(res) { return res.json(); });
    },

    loadChartJS: function() {
        if (window.Chart) return Promise.resolve();
        return new Promise(function(resolve) {
            var script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/chart.js';
            script.onload = resolve;
            document.head.appendChild(script);
        });
    },

    render: function(data) {
        var self = this;
        var container = E('div', { class: 'cbi-map', id: 'vless-container' });
        
        self.chartLabels = Array(20).fill('');
        self.chartDataDown = Array(20).fill(0);
        self.chartDataUp = Array(20).fill(0);
        self.lastTotalDown = null;
        self.lastTotalUp = null;
        self.chartInstance = null;

        self.loadChartJS().then(function() {
            self.drawContent(container, data);
            
            if (self.autoRefresh && !self.timer) {
                self.startPolling(container);
            }
        });

        return container;
    },

    startPolling: function(container) {
        var self = this;
        self.timer = setInterval(function() {
            self.load().then(function(data) {
                dom.content(container, null);
                self.drawContent(container, data);
            });
        }, 2000);
    },

    formatBytes: function(bytes) {
        if (bytes === 0) return '0 B';
        var k = 1024,
            sizes = ['B', 'KB', 'MB', 'GB', 'TB'],
            i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    },

    formatTime: function(dateStr) {
        var d = new Date(dateStr);
        return d.toLocaleTimeString();
    },

    isPrivateIP: function(ip) {
        return /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.|127\.)/.test(ip);
    },

    enrichExternalIPs: function() {
        var self = this;
        for (var ip in self.ipStats) {
            if (!self.isPrivateIP(ip) && !self.geoCache[ip] && !self.ipToUser[ip]) {
                (function(targetIp) {
                    self.geoCache[targetIp] = 'loading';
                    fetch('http://ip-api.com/json/' + targetIp + '?fields=status,country,regionName,city,org&lang=ru')
                        .then(function(r) { return r.json(); })
                        .then(function(geo) {
                            if (geo.status === 'success') {
                                self.geoCache[targetIp] = (geo.org || '') + ', ' + (geo.city || '') + ', ' + (geo.country || '');
                            } else {
                                self.geoCache[targetIp] = 'Внешний IP';
                            }
                        })
                        .catch(function() { self.geoCache[targetIp] = 'Внешний IP'; });
                })(ip);
            }
        }
    },

    updateLogs: function(connections, ipToUser) {
        var self = this;
        var now = new Date();
        if (ipToUser) {
            for (var ip in ipToUser) {
                self.ipToUser[ip] = ipToUser[ip];
            }
        }
        connections.forEach(function(c) {
            var id = c.id;
            var ip = c.metadata.sourceIP;
            if (!ip) return;
            
            if (!self.ipStats[ip]) {
                self.ipStats[ip] = { down: 0, up: 0, hosts: {}, lastSeen: now };
            }
            
            var prevDown = 0;
            var prevUp = 0;
            if (self.seenConnections[id]) {
                prevDown = self.seenConnections[id].down;
                prevUp = self.seenConnections[id].up;
            }
            
            var deltaDown = Math.max(0, c.download - prevDown);
            var deltaUp = Math.max(0, c.upload - prevUp);
            
            self.ipStats[ip].down += deltaDown;
            self.ipStats[ip].up += deltaUp;
            self.ipStats[ip].lastSeen = now;
            
            if (c.metadata.host) {
                self.ipStats[ip].hosts[c.metadata.host] = true;
            }
            
            self.seenConnections[id] = { down: c.download, up: c.upload };
        });
        self.enrichExternalIPs();
    },

    drawContent: function(container, data) {
        var self = this;
        var vlessNodes = data.users || [];
        var metadata = data.metadata || {};
        var stats = data.stats || { connections: [] };
        var sni = data.sni || 'www.vk.com';
        var engine = data.engine || 'sing-box';
        var engineVer = data.engine_ver || '';
        var userStats = data.user_stats || {};

        if (stats.connections) {
            self.updateLogs(stats.connections, data.ip_to_user || {});
        }

        var isXray = engine === 'xray';
        var engineBadge = E('div', {
            style: 'display: inline-flex; align-items: center; gap: 10px; padding: 8px 16px; border-radius: 20px; font-size: 0.9em; font-weight: bold; margin-bottom: 20px; ' +
                (isXray
                    ? 'background: linear-gradient(135deg, #1a1a2e, #16213e); color: #00d4aa; border: 1px solid #00d4aa33;'
                    : 'background: #fff8e1; color: #f57c00; border: 1px solid #ffcc80;')
        }, [
            E('span', { style: 'font-size: 1.2em;' }, isXray ? '⚡' : '🟡'),
            E('span', {}, isXray
                ? 'Ядро: Xray-core ' + engineVer + ' — per-user статистика активна'
                : 'Ядро: sing-box ' + engineVer + ' (фолбек) — статистика по IP')
        ]);

        var totalDown = stats.downloadTotal || 0;
        var totalUp = stats.uploadTotal || 0;
        var memory = self.formatBytes(stats.memory || 0);
        
        var speedDownStr = '0 B/s';
        var speedUpStr = '0 B/s';
        
        if (self.lastTotalDown !== null && self.lastTotalUp !== null) {
            var diffDown = totalDown - self.lastTotalDown;
            var diffUp = totalUp - self.lastTotalUp;
            
            self.chartDataDown.push((diffDown / 2 / 1024 / 1024) * 8);
            self.chartDataDown.shift();
            
            self.chartDataUp.push((diffUp / 2 / 1024 / 1024) * 8);
            self.chartDataUp.shift();
            
            var d = new Date();
            self.chartLabels.push(d.getHours() + ':' + ('0'+d.getMinutes()).slice(-2) + ':' + ('0'+d.getSeconds()).slice(-2));
            self.chartLabels.shift();
            
            speedDownStr = parseFloat((diffDown / 2 / 1024 / 1024) * 8).toFixed(2) + ' Mbps';
            speedUpStr = parseFloat((diffUp / 2 / 1024 / 1024) * 8).toFixed(2) + ' Mbps';
        }
        
        self.lastTotalDown = totalDown;
        self.lastTotalUp = totalUp;

        var statsDiv = E('div', { style: 'display: flex; gap: 20px; margin-bottom: 20px; background: #f8f9fa; padding: 15px; border-radius: 8px; border: 1px solid #ddd;' }, [
            E('div', { style: 'flex: 1; text-align: center;' }, [
                E('h3', { style: 'margin: 0; color: #333;' }, 'Скачано'),
                E('div', { style: 'font-size: 24px; font-weight: bold; color: #0056b3;' }, self.formatBytes(totalDown)),
                E('div', { style: 'font-size: 14px; color: #0056b3; margin-top: 5px;' }, '↓ ' + speedDownStr)
            ]),
            E('div', { style: 'flex: 1; text-align: center; border-left: 1px solid #ccc; border-right: 1px solid #ccc;' }, [
                E('h3', { style: 'margin: 0; color: #333;' }, 'Загружено'),
                E('div', { style: 'font-size: 24px; font-weight: bold; color: #28a745;' }, self.formatBytes(totalUp)),
                E('div', { style: 'font-size: 14px; color: #28a745; margin-top: 5px;' }, '↑ ' + speedUpStr)
            ]),
            E('div', { style: 'flex: 1; text-align: center;' }, [
                E('h3', { style: 'margin: 0; color: #333;' }, 'Память ядра'),
                E('div', { style: 'font-size: 24px; font-weight: bold; color: #6c757d;' }, memory)
            ])
        ]);

        var chartContainer = E('div', { style: 'width: 100%; height: 250px; margin-bottom: 30px; padding: 10px; background: white; border-radius: 8px; border: 1px solid #ddd;' }, [
            E('canvas', { id: 'speedChartCanvas' })
        ]);

        var controlsDiv = E('div', { style: 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;' }, [
            E('div', {}, [
                E('button', {
                    class: 'btn cbi-button-positive',
                    click: function() {
                        var newName = prompt('Введите имя нового товарища:');
                        if (newName) {
                            self.apiCall('add_user', { name: newName }).then(function() { location.reload(); });
                        }
                    }
                }, 'Добавить товарища'),
                ' ',
                E('button', {
                    class: 'btn',
                    style: 'background-color: #dc3545; color: white;',
                    click: function() {
                        if (confirm('ВНИМАНИЕ! Это остановит и отключит всех пользователей кроме Admin! Продолжить?')) {
                            self.apiCall('panic', {}).then(function() { location.reload(); });
                        }
                    }
                }, 'Остановить всех (Panic)')
            ]),
            E('div', { style: 'display: flex; gap: 15px; align-items: center;' }, [
                E('div', {}, [
                    E('label', { style: 'margin-right: 5px; font-weight: bold;' }, 'SNI:'),
                    E('span', { 
                        style: 'cursor: pointer; border-bottom: 1px dashed #ccc; color: #0056b3;', 
                        click: function() {
                            var newSni = prompt('Введите новый SNI домен для маскировки:', sni);
                            if (newSni && newSni !== sni) {
                                self.apiCall('change_sni', { sni: newSni }).then(function() { location.reload(); });
                            }
                        }
                    }, sni)
                ])
            ])
        ]);

        var table = E('table', { class: 'table cbi-section-table' }, [
            E('tr', { class: 'tr table-titles' }, [
                E('th', { class: 'th' }, 'Имя'),
                E('th', { class: 'th' }, 'Статус'),
                isXray ? E('th', { class: 'th' }, 'Трафик ↓/↑') : null,
                E('th', { class: 'th' }, 'Управление')
            ].filter(Boolean))
        ]);

        vlessNodes.forEach(function(u) {
            var meta = metadata[u.uuid] || { name: 'Comrade', enabled: true };
            var nameEl = E('span', {
                style: 'cursor: pointer; border-bottom: 1px dashed #ccc;',
                click: function() {
                    var newName = prompt('Введите новое имя:', meta.name);
                    if (newName) {
                        self.apiCall('rename_user', { uuid: u.uuid, name: newName }).then(function() { location.reload(); });
                    }
                }
            }, meta.name);

            var statusStr = meta.enabled ? E('span', { style: 'color: green; font-weight: bold;' }, 'Активен') : E('span', { style: 'color: red;' }, 'Пауза');

        var trafficCell = null;
        if (isXray) {
                var uDown = userStats[u.uuid + '_down'] || 0;
                var uUp = userStats[u.uuid + '_up'] || 0;
                trafficCell = E('td', { class: 'td' }, [
                    E('span', { style: 'color: #0056b3;' }, '↓ ' + self.formatBytes(uDown)),
                    E('br'),
                    E('span', { style: 'color: #28a745;' }, '↑ ' + self.formatBytes(uUp))
                ]);
            }

            var linkStr = `vless://${u.uuid}@194.187.150.210:443?type=tcp&security=reality&pbk=BFcP8z6ECHgU7KOTabcmiOC9RZvPANKeDiIaNjkuGkk&fp=chrome&sni=${sni}&sid=12345678&spx=%2F&flow=xtls-rprx-vision#${encodeURIComponent(meta.name)}`;

            var btnQr = E('button', {
                class: 'btn',
                style: 'background-color: #17a2b8; color: white;',
                click: (function(capturedLink, capturedName) {
                    return function() {
                        var copyBtn = E('button', {
                            class: 'btn cbi-button-positive',
                            click: function() {
                                navigator.clipboard.writeText(capturedLink).then(function() {
                                    copyBtn.textContent = '✓ Скопировано!';
                                    setTimeout(function() { copyBtn.textContent = 'Скопировать ключ'; }, 2000);
                                }).catch(function() {
                                    var ta = document.createElement('textarea');
                                    ta.value = capturedLink;
                                    document.body.appendChild(ta);
                                    ta.select();
                                    document.execCommand('copy');
                                    document.body.removeChild(ta);
                                    copyBtn.textContent = '✓ Скопировано!';
                                    setTimeout(function() { copyBtn.textContent = 'Скопировать ключ'; }, 2000);
                                });
                            }
                        }, 'Скопировать ключ');

                        ui.showModal('QR-код: ' + capturedName, [
                            E('div', { style: 'text-align: center; padding: 20px;' }, [
                                E('img', { src: 'https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=' + encodeURIComponent(capturedLink), width: 250, height: 250 }),
                                E('div', { style: 'margin-top: 15px; color: #666;' }, 'Отсканируйте код приложением v2rayNG или NekoBox')
                            ]),
                            E('div', { style: 'display: flex; justify-content: space-between; align-items: center; margin-top: 10px;' }, [
                                copyBtn,
                                E('button', { class: 'btn', click: ui.hideModal }, 'Закрыть')
                            ])
                        ]);
                    };
                })(linkStr, meta.name)
            }, 'QR-код');

            var btnPause = E('button', {
                class: 'btn cbi-button-apply',
                click: function() {
                    self.apiCall('toggle_user', { uuid: u.uuid }).then(function() { location.reload(); });
                }
            }, meta.enabled ? 'Пауза' : 'Включить');

            var btnDelete = E('button', {
                class: 'btn cbi-button-remove',
                click: function() {
                    if (confirm('Точно удалить ' + meta.name + '?')) {
                        self.apiCall('delete_user', { uuid: u.uuid }).then(function() { location.reload(); });
                    }
                }
            }, 'Удалить');

            table.appendChild(E('tr', { class: 'tr cbi-rowstyle-1' }, [
                E('td', { class: 'td' }, nameEl),
                E('td', { class: 'td' }, statusStr),
                trafficCell,
                E('td', { class: 'td' }, [ btnQr, ' ', btnPause, ' ', btnDelete ])
            ].filter(Boolean)));
        });

        var connTable = E('table', { class: 'table cbi-section-table' }, [
            E('tr', { class: 'tr table-titles' }, [
                E('th', { class: 'th' }, 'Пользователь / IP'),
                E('th', { class: 'th' }, 'Сайты (История)'),
                E('th', { class: 'th' }, 'Трафик за сессию'),
                E('th', { class: 'th' }, 'Последняя активность')
            ])
        ]);

        var activeConns = 0;
        for (var ip in self.ipStats) {
            activeConns++;
            var c = self.ipStats[ip];
            var hostsArr = Object.keys(c.hosts);
            
            var btnSites = E('button', {
                class: 'btn',
                style: 'background-color: #f8f9fa; border: 1px solid #ccc; font-size: 0.9em;',
                click: (function(targetIp, targetHosts) {
                    return function() {
                        var siteList = E('ul', { style: 'max-height: 350px; overflow-y: auto; text-align: left; padding: 10px 20px; border: 1px solid #eee; background: #fafafa;' }, 
                            targetHosts.sort().map(function(h) { 
                                return E('li', { style: 'padding: 4px 0; border-bottom: 1px solid #eee;' }, h); 
                            })
                        );
                        ui.showModal('Сайты: ' + targetIp, [
                            siteList,
                            E('div', { class: 'right', style: 'margin-top: 15px;' }, [
                                E('button', { class: 'btn', click: ui.hideModal }, 'Закрыть')
                            ])
                        ]);
                    };
                })(ip, hostsArr)
            }, 'Сайтов: ' + hostsArr.length + ' (Открыть)');

            var trafficStr = E('div', {}, [
                E('span', { style: 'color: #0056b3;' }, '↓ ' + self.formatBytes(c.down)),
                ' / ',
                E('span', { style: 'color: #28a745;' }, '↑ ' + self.formatBytes(c.up))
            ]);

            var userName = self.ipToUser[ip];
            var geoInfo = self.geoCache[ip];
            var isExternal = !self.isPrivateIP(ip);

            var ipCell;
            if (userName) {
                ipCell = E('td', { class: 'td' }, [
                    E('div', {}, [
                        E('span', { style: 'font-weight: bold; color: #0056b3;' }, '📱 ' + userName),
                        E('div', { style: 'font-size: 0.8em; color: #aaa;' }, ip)
                    ])
                ]);
            } else if (isExternal) {
                var geoStr = geoInfo && geoInfo !== 'loading' ? geoInfo : (geoInfo === 'loading' ? '⏳ Определяю...' : '🌍 Внешний');
                ipCell = E('td', { class: 'td' }, [
                    E('div', {}, [
                        E('span', { style: 'font-weight: bold; color: #6f42c1;' }, '🌍 ' + geoStr),
                        E('div', { style: 'font-size: 0.8em; color: #aaa;' }, ip)
                    ])
                ]);
            } else {
                ipCell = E('td', { class: 'td' }, [
                    E('span', { style: 'font-weight: bold; font-family: monospace;' }, ip)
                ]);
            }

            connTable.appendChild(E('tr', { class: 'tr cbi-rowstyle-1' }, [
                ipCell,
                E('td', { class: 'td' }, btnSites),
                E('td', { class: 'td' }, trafficStr),
                E('td', { class: 'td', style: 'color: #888;' }, self.formatTime(c.lastSeen))
            ]));
        }

        if (activeConns === 0) {
            connTable.appendChild(E('tr', { class: 'tr cbi-rowstyle-1' }, [
                E('td', { class: 'td', colspan: 4, style: 'text-align: center; color: #777;' }, 'Лог посещений пуст. Ожидание данных...')
            ]));
        }

        container.appendChild(E('h2', 'Управление пользователями VLESS'));
        container.appendChild(engineBadge);
        container.appendChild(statsDiv);
        container.appendChild(chartContainer);
        container.appendChild(controlsDiv);
        container.appendChild(table);
        container.appendChild(E('h3', { style: 'margin-top: 40px;' }, 'Журнал активности (Логгер)'));
        container.appendChild(connTable);

        setTimeout(function() {
            var ctx = document.getElementById('speedChartCanvas');
            if (ctx) {
                if (self.chartInstance) {
                    self.chartInstance.destroy();
                }
                self.chartInstance = new Chart(ctx, {
                    type: 'line',
                    data: {
                        labels: self.chartLabels,
                        datasets: [
                            { label: 'Скачивание (Mbps)', data: self.chartDataDown, borderColor: '#0056b3', backgroundColor: 'rgba(0, 86, 179, 0.1)', fill: true, tension: 0.4 },
                            { label: 'Загрузка (Mbps)', data: self.chartDataUp, borderColor: '#28a745', backgroundColor: 'rgba(40, 167, 69, 0.1)', fill: true, tension: 0.4 }
                        ]
                    },
                    options: { 
                        responsive: true, 
                        maintainAspectRatio: false, 
                        animation: false, 
                        scales: { 
                            y: { beginAtZero: true, suggestedMax: 1 } 
                        } 
                    }
                });
            }
        }, 50);
    },
    
    handleSaveApply: null,
    handleSave: null,
    handleReset: null
});
