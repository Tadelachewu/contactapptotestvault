require("dotenv").config();
const express = require("express");
const cors = require("cors");
const nodemailer = require("nodemailer");
const axios = require("axios");

const app = express();
app.use(cors());
app.use(express.json());

const VAULT_ADDR = process.env.VAULT_ADDR;
const ROLE_ID = process.env.ROLE_ID;
const SECRET_ID = process.env.SECRET_ID;
const APP_NAME = process.env.APP_NAME || "contact-app";
const PORT = process.env.PORT || 5000;

let token = null;

async function loginVault() {
  if (!VAULT_ADDR || !ROLE_ID || !SECRET_ID) {
    throw new Error("Missing VAULT_ADDR / ROLE_ID / SECRET_ID");
  }

  const res = await axios.post(`${VAULT_ADDR}/v1/auth/approle/login`, {
    role_id: ROLE_ID,
    secret_id: SECRET_ID,
  });

  token = res.data.auth.client_token;
}

async function getEmailConfig() {
  if (!token) await loginVault();

  try {
    const res = await axios.get(`${VAULT_ADDR}/v1/kv/data/${APP_NAME}/config`, {
      headers: { "X-Vault-Token": token },
    });

    const data = res.data.data.data || {};
    return {
      user: data.email_user,
      pass: data.email_pass,
      to: data.email_to || data.email_user,
    };
  } catch (err) {
    if (err?.response?.status === 403 || err?.response?.status === 401) {
      token = null;
      await loginVault();
      const res = await axios.get(`${VAULT_ADDR}/v1/kv/data/${APP_NAME}/config`, {
        headers: { "X-Vault-Token": token },
      });
      const data = res.data.data.data || {};
      return {
        user: data.email_user,
        pass: data.email_pass,
        to: data.email_to || data.email_user,
      };
    }
    throw err;
  }
}

app.post("/contact", async (req, res) => {
  try {
    const { name, email, message } = req.body;
    if (!name || !email || !message) {
      return res.status(400).json({ success: false, message: "All fields required" });
    }

    const creds = await getEmailConfig();
    if (!creds.user || !creds.pass) {
      return res.status(500).json({ success: false, message: "Missing email_user/email_pass in Vault" });
    }

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: creds.user, pass: creds.pass },
    });

    await transporter.sendMail({
      from: creds.user,
      to: creds.to,
      subject: `Contact from ${name}`,
      text: `${email}\n\n${message}`,
    });

    res.json({ success: true, message: "Email sent successfully" });
  } catch (err) {
    res.status(500).json({ success: false, message: err?.response?.data || err.message });
  }
});

app.listen(PORT, async () => {
  try {
    await loginVault();
    console.log(`Contact App running on http://localhost:${PORT}`);
  } catch (e) {
    console.error("Vault login failed:", e.message);
    console.log(`Contact App still running on http://localhost:${PORT} (will retry on request)`);
  }
});