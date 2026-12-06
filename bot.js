import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } from "@whiskeysockets/baileys";
import pino from "pino";
import fs from "fs";

const OWNER_NUMBER = (process.env.OWNER_NUMBER || "").replace(/[^0-9]/g, "");
const PAIRING_NUMBER = (process.env.PAIRING_NUMBER || OWNER_NUMBER).replace(/[^0-9]/g, "");
const OWNER_JID = OWNER_NUMBER ? OWNER_NUMBER + "@s.whatsapp.net" : "";

const HARGA_TEXT = `*BIOMETRIK DSE - HARGA*
ISAT: Rp4.700
XL / AXIS / SF: Rp5.000
TSEL: Rp7.500
JAM: 08.00 - 00.00 WIB
FORMAT: NOMOR SPASI 4-DIGIT ICCID
Contoh: 0895xxxxxxx 6479`;

const MENU_TEXT = `*BOT DSE - MENU*
!menu - Lihat menu ini
!ping - Cek bot aktif
!harga - Cek harga biometrik
!list NOMOR SPASI ICCID - Kirim list ke admin
Contoh: !list 0895xxxxxxx 6479`;

const BAD_WORDS = ["penipu", "scam", "spam", "nippu", "penipuan"];

let pairingJalan = false;
async function startBot() {
  if (pairingJalan) { console.log("Bot sudah jalan, skip start ganda."); return; }
  pairingJalan = true;
  const { state, saveCreds } = await useMultiFileAuthState("auth_info");
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    logger: pino({ level: "silent" }),
    printQRInTerminal: false,
    auth: state,
    browser: ["BOT-DSE", "Chrome", "1.0.0"],
  });

  sock.ev.on("creds.update", saveCreds);

  const USE_QR = (process.env.USE_QR || "").toLowerCase() === "true";
  if (USE_QR) { console.log("MODE QR AKTIF - Scan QR di Logs, jangan pakai kode pairing."); }
  // Minta pairing code SETELAH koneksi stabil - jangan langsung
  if (!sock.authState.creds.registered && !USE_QR) {
    const mintaKode = async (percobaan = 1) => {
      try {
        console.log(`Menunggu 5 detik sebelum minta kode pairing (percobaan ${percobaan})...`);
        await new Promise(r => setTimeout(r, 5000));
        if (sock.authState.creds.registered) { console.log("Sudah terdaftar, batal minta kode."); return; }
        const code = await sock.requestPairingCode(PAIRING_NUMBER);
        console.log("========================================");
        console.log("KODE PAIRING LU: " + code);
        console.log("Nomor: " + PAIRING_NUMBER);
        console.log("CEPPET! Kode cuma hidup 20-30 detik!");
        console.log("========================================");
      } catch (e) {
        console.log("Gagal minta kode pairing:", e.message);
        if (percobaan < 5) {
          console.log("Coba lagi dalam 5 detik...");
          setTimeout(() => mintaKode(percobaan + 1), 5000);
        }
      }
    };
    mintaKode();
  }

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      console.log("========================================");
      console.log("QR BOT DSE - SCAN PAKAI WA LU:");
      console.log("Buka link ini di browser kalau QR di bawah pecah:");
      console.log("https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=" + encodeURIComponent(qr));
      console.log("========================================");
      console.log("QR string (kalau QR kotak-kotak di atas pecah, pakai link di atas):");
      console.log(qr);
      console.log("========================================");
      console.log("Kalau cuma 1 HP: copy link di atas, buka di browser, screenshot QR-nya, terus scan dari galeri.");
      console.log("Kalau ada 2 HP: langsung scan QR di layar ini.");
      console.log("========================================");
    }
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log("Koneksi putus, kode:", code);
      if (code === 405) {
        console.log("Kode 405 = sesi lama nyangkut. Hapus auth_info, mulai dari NOL...");
        try { fs.rmSync("auth_info", { recursive: true, force: true }); console.log("auth_info dihapus, restart bersih dalam 5 detik..."); } catch (e) { console.log("Gagal hapus auth:", e.message); }
        pairingJalan = false; setTimeout(() => startBot(), 5000);
        return;
      }
      // Jangan mati kalau belum ke-pairing. Selalu restart, kecuali benar-benar logout setelah connected.
      const isLoggedOut = code === DisconnectReason.loggedOut && sock.authState.creds.registered;
      if (!isLoggedOut) {
        console.log("Restart bot dalam 3 detik + minta kode pairing baru...");
        pairingJalan = false; setTimeout(() => startBot(), 3000);
      } else {
        console.log("Sudah logout, hapus auth_info dan redeploy.");
      }
    } else if (connection === "open") {
      console.log("BOT DSE CONNECTED - SIAP!");
    }
  });

  sock.ev.on("messages.upsert", async ({ messages }) => {
    for (const msg of messages) {
      try {
        if (!msg.message || msg.key.fromMe) continue;
        const from = msg.key.remoteJid;
        const isGroup = from.endsWith("@g.us");
        const sender = msg.key.participant || from;
        const text = msg.message?.conversation || msg.message?.extendedTextMessage?.text || msg.message?.imageMessage?.caption || "";
        if (!text) continue;
        const lower = text.toLowerCase();

        // Auto-kick kata kasar / penipu di grup
        if (isGroup && BAD_WORDS.some(w => lower.includes(w))) {
          try {
            await sock.sendMessage(from, { text: `Maaf @${sender.split("@")[0]}, kata dilarang.`, mentions: [sender] });
            await sock.groupParticipantsUpdate(from, [sender], "remove");
            await sock.sendMessage(from, { delete: msg.key });
          } catch {}
          continue;
        }

        if (lower === "!ping" || lower === "!menu" || lower === "!start") {
          await sock.sendMessage(from, { text: lower === "!ping" ? "BOT AKTIF ✅\n" + MENU_TEXT : MENU_TEXT });
          continue;
        }
        if (lower === "!harga") {
          await sock.sendMessage(from, { text: HARGA_TEXT });
          continue;
        }

        // !kick - hanya admin grup
        if (lower.startsWith("!kick")) {
          const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
          if (mentioned.length > 0 && isGroup) {
            await sock.groupParticipantsUpdate(from, mentioned, "remove");
            await sock.sendMessage(from, { text: "User di-kick." });
          }
          continue;
        }

        // !list NOMOR SPASI ICCID -> forward ke owner + hapus di grup
        if (lower.startsWith("!list")) {
          const payload = text.slice(5).trim();
          const parts = payload.split(/\s+/);
          if (parts.length < 2) {
            await sock.sendMessage(from, { text: "Format salah boss.\nPakai: !list NOMOR SPASI ICCID\nContoh: !list 0895xxxxxxx 6479" });
            continue;
          }
          const nomor = parts[0];
          const iccid = parts[1];
          if (OWNER_JID) {
            await sock.sendMessage(OWNER_JID, { text: `*LIST BARU - BIOMETRIK DSE*\nDari: @${sender.split("@")[0]}\nGrup: ${isGroup ? from : "Private"}\nNomor: ${nomor}\nICCID: ${iccid}\n\nStatus: MENUNGGU PERSETUJUAN OPERATOR` , mentions: [sender] });
          }
          await sock.sendMessage(from, { text: "LIST TERSIMPAN ✅\nSEDANG DIPROSES MOHON TUNGGU\nStatus: MENUNGGU PERSETUJUAN OPERATOR" });
          if (isGroup) {
            try { await sock.sendMessage(from, { delete: msg.key }); } catch {}
          }
          continue;
        }

        // Private chat auto-reply singkat
        if (!isGroup && (lower.includes("harga") || lower.includes("menu") || lower.includes("list"))) {
          await sock.sendMessage(from, { text: MENU_TEXT + "\n\n" + HARGA_TEXT });
        }
      } catch (e) {
        console.log("Error handle msg:", e.message);
      }
    }
  });
}

startBot();
