# KiranaTap — AI-Powered Zero-Login Storefront & Order Desk

KiranaTap is a mobile-first web application deployed on **Google Cloud Run** that turns any neighborhood *kirana* store into an AI-assisted digital storefront with zero app installs, logins, or OTPs required for customers.

## Live Links & Demo
* **Live App (Customer Storefront):** https://shopmate-ai-3059-980867145474.asia-east1.run.app/shop
* **Video Walkthrough (2:27):** https://youtu.be/HkKNHM_2ejo

## Core Features
* **Zero-Login Counter QR Entry (`/shop`):** Customers scan the printable Counter QR standee to open the store catalog immediately on any mobile browser.
* **Multilingual & Code-Mixed Ordering:** Parses natural language grocery requests in English, Kannada, and code-mixed *Kanglish* (e.g., *"2 kg sona masoori rice matte 1 litre nandini milk kodi"*) into structured cart items using Gemini structured outputs.
* **Policy-Grounded Store Assistant:** Answers shopper questions on store timings, delivery radius, minimum order value, and UPI/payment policies strictly from the merchant's uploaded policy document.
* **Real-Time Owner Desk (`/owner`):** Enables shopkeepers to manage live inventory, update store policies, generate their Counter QR standee, and approve incoming orders in real time—issuing an itemized digital bill and counter **Pickup Token**.

## Tech Stack
* **AI & Grounding:** Google Gemini API (structured JSON schema output + document-grounded Q&A)
* **Deployment & Hosting:** Google Cloud Run (`asia-east1`)
* **Frontend & Backend:** Full-stack web application with per-visitor rate limiting and server-side validation

## Local Setup & Run Instructions
1. **Clone the repository:**
   ```bash
   git clone [https://github.com/kiranraykar2016/kiranatap.git](https://github.com/kiranraykar2016/kiranatap.git)
   cd kiranatap


2. **Install dependencies:**
   ```bash
   npm install

3. **Configure environment variables:**
    Create a .env file in the project root and add your Gemini API key:
    

GEMINI_API_KEY= our_api_key_here


4. **Run locally:**
Bash

npm run dev
  
