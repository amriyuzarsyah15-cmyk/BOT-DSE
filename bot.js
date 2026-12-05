
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys')
const pino = require('pino')
const qrcode = require('qrcode-terminal')
const fs = require('fs')

// CONFIG - EDIT DI SINI
const OWNER = '628xxxxxxxxxx@s.whatsapp.net' // ganti nomor owner, format 62...
const PREFIX = '!'
const KATA_TERLARANG = ['penipu', 'spam', 'scam', 'nipuu']
const GROUP_ONLY_KICK = true

async function start() {
    const { state, saveCreds } = await useMultiFileAuthState('session')
    const { version } = await fetchLatestBaileysVersion()
    const sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        auth: state,
        browser: ['Bot WA', 'Chrome', '1.0']
    })

    sock.ev.on('creds.update', saveCreds)

    sock.ev.on('connection.update', (u) => {
        const { connection, lastDisconnect, qr } = u
        if (qr) {
            console.log('\n=== SCAN QR INI DI WA > LINKED DEVICES ===')
            qrcode.generate(qr, { small: true })
        }
        if (connection === 'close') {
            const reason = lastDisconnect?.error?.output?.statusCode
            console.log('Koneksi putus, kode:', reason)
            if (reason !== DisconnectReason.loggedOut) start()
            else console.log('Logout. Hapus folder session lalu jalankan lagi.')
        }
        if (connection === 'open') console.log('✅ BOT ONLINE!')
    })

    sock.ev.on('messages.upsert', async ({ messages }) => {
        const m = messages[0]
        if (!m.message || m.key.fromMe) return
        const from = m.key.remoteJid
        const isGroup = from.endsWith('@g.us')
        const sender = m.key.participant || m.key.remoteJid
        const text = m.message.conversation || m.message.extendedTextMessage?.text || m.message.imageMessage?.caption || ''
        const body = text.trim()
        const lower = body.toLowerCase()

        // ANTI PENIPU / SPAM - AUTO KICK DI GRUP
        if (isGroup && KATA_TERLARANG.some(k => lower.includes(k))) {
            try {
                await sock.sendMessage(from, { text: `⚠️ @${sender.split('@')[0]} terdeteksi kata terlarang, dikeluarkan dari grup.`, mentions: [sender] })
                await sock.groupParticipantsUpdate(from, [sender], 'remove')
                console.log('KICK:', sender, 'karena:', body)
            } catch(e){ console.log('Gagal kick:', e.message) }
            return
        }

        if (!body.startsWith(PREFIX)) return
        const cmd = body.slice(1).split(' ')[0].toLowerCase()
        const args = body.slice(1).split(' ').slice(1).join(' ')

        const reply = (t) => sock.sendMessage(from, { text: t }, { quoted: m })

        if (cmd === 'menu' || cmd === 'start') {
            reply(`🤖 *BOT WA AKTIF*\n\n!menu - Lihat menu\n!ping - Cek bot hidup\n!list - Minta list (diteruskan ke admin)\n!harga - Cek harga\n!owner - Info owner\n\nKetik !list spasi isi list kamu.`)
        }
        else if (cmd === 'ping') reply('Pong! Bot aktif ✅')
        else if (cmd === 'owner') reply('Owner bot ini: wa.me/628xxxxxxxxxx (ganti di bot.js)')
        else if (cmd === 'harga') reply(`💰 *HARGA*\n\nEdit harga di bot.js bagian cmd harga.\nContoh:\nISAT 4.700\nXL 5.000\nTSEL 7.500`)
        else if (cmd === 'list') {
            if (!args) return reply('Format: !list NOMOR SPASI 4-digit ICCID\nContoh: !list 0895******* 6479')
            // Teruskan ke owner/admin + hapus pesan pengirim di grup
            await sock.sendMessage(OWNER, { text: `📥 *LIST BARU*\nDari: @${sender.split('@')[0]}\nGrup: ${from}\nIsi: ${args}`, mentions: [sender] })
            if (isGroup) {
                try { await sock.sendMessage(from, { delete: m.key }) } catch(e){}
            }
            reply('✅ List kamu sudah diteruskan ke admin. Mohon tunggu proses.')
        }
        else if (cmd === 'kick' && isGroup) {
            // !kick @orang - hanya admin grup
            const metadata = await sock.groupMetadata(from)
            const admins = metadata.participants.filter(p => p.admin).map(p => p.id)
            if (!admins.includes(sender)) return reply('Khusus admin grup.')
            const target = m.message.extendedTextMessage?.contextInfo?.mentionedJid?.[0]
            if (!target) return reply('Tag orangnya: !kick @nama')
            await sock.groupParticipantsUpdate(from, [target], 'remove')
            reply('✅ Berhasil kick.')
        }
    })
}
start()
