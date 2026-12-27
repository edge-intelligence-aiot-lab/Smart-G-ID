import fs from "node:fs";
import path from "node:path";
import { initializeApp, cert, getApps, getApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

// Change this if you want a different default 6-digit PIN for all seeded farmers.
// You can also add an optional `pin: "654321"` field to any individual farmer below.
const DEFAULT_PIN = "123456";
const DRY_RUN = process.argv.includes("--dry-run");
const SEED_PAYOUT = !process.argv.includes("--no-payout");

// 1. Load .env.local (or .env) without requiring extra dependencies
function loadEnvFile(filename) {
  const filePath = path.resolve(process.cwd(), filename);
  if (!fs.existsSync(filePath)) return;

  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env");

// 2. Initialize Firebase Admin SDK (mirrors lib/firebaseAdmin.ts)
function formatPrivateKey(key) {
  return key ? key.replace(/\\n/g, "\n") : undefined;
}

function getFirebaseAdmin() {
  if (getApps().length > 0) return getApp();

  if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
    const parsed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
    if (parsed.private_key) {
      parsed.private_key = formatPrivateKey(parsed.private_key);
    }
    return initializeApp({ credential: cert(parsed) });
  }

  const projectId =
    process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = formatPrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (!projectId || !clientEmail || !privateKey || privateKey.includes("...")) {
    throw new Error(
      "Missing Firebase Admin credentials in .env.local. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT_KEY)."
    );
  }

  return initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
  });
}

// 3. Phone & location formatters (mirrors lib/phoneAuth.ts and app/register/page.tsx)
function normalizePhoneDigits(raw) {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("09") && digits.length === 11) return `63${digits.slice(1)}`;
  if (digits.startsWith("9") && digits.length === 10) return `63${digits}`;
  return digits;
}

function formatPhoneE164(raw) {
  const normalized = normalizePhoneDigits(raw);
  return normalized ? `+${normalized}` : "";
}

function phoneToSyntheticEmail(raw) {
  return `${normalizePhoneDigits(raw)}@smartgid.app`;
}

function buildFarmLocation(f) {
  return [
    f.specificAddress?.trim(),
    f.barangay?.trim() ? `Brgy. ${f.barangay.trim()}` : "",
    f.city?.trim(),
    f.province?.trim(),
    f.region?.trim(),
    "Philippines",
  ]
    .filter(Boolean)
    .join(", ");
}

// 4. 20 farmers to register (includes John Bernal on 09955565437)
const FARMERS_TO_REGISTER = [
  {
    fullName: "Elena Marasigan",
    phone: "09955565431",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Mandulog",
    specificAddress: "Purok 4, Sitio Taparak",
  },
  {
    fullName: "Roberto Dizon",
    phone: "09955565432",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Digkilaan",
    specificAddress: "Purok 2, Green Valley Farm",
  },
  {
    fullName: "Clarissa Bautista",
    phone: "09955565433",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Hindang",
    specificAddress: "Purok 1, Sitio Cabaro",
  },
  {
    fullName: "Fernando Ocampo",
    phone: "09955565434",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Mainit",
    specificAddress: "Purok 3, Sitio Upper Mainit, Ocampo Agri-Farm",
  },
  {
    fullName: "Teresita Villanueva",
    phone: "09955565435",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Kalilangan",
    specificAddress: "Purok 5, Sitio Kapatagan",
  },
  {
    fullName: "Danilo Soriano",
    phone: "09955565436",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Dulag",
    specificAddress: "Purok 2, Soriano Coconut & Cacao Farm",
  },
  {
    fullName: "John Bernal",
    phone: "09955565437",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Suarez",
    specificAddress: "Purok 3, Bernal Livestock Farm",
  },
  {
    fullName: "Marisol Pascual",
    phone: "09955565438",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Lanipao",
    specificAddress: "Purok 6, Sitio Lantad",
  },
  {
    fullName: "Arturo Mendoza",
    phone: "09955565439",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Panoroganan",
    specificAddress: "Purok 1, Sitio Biga, Mendoza Integrated Farm",
  },
  {
    fullName: "Lorna Castillo",
    phone: "09955565440",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Bonbonon",
    specificAddress: "Purok 3, Sitio Upper Bonbonon",
  },
  {
    fullName: "Ernesto Navarro",
    phone: "09955565441",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Pugaan",
    specificAddress: "Purok 4, Navarro Rice & Corn Farm",
  },
  {
    fullName: "Jocelyn Tolentino",
    phone: "09955565442",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Kabacsanan",
    specificAddress: "Purok 2, Sitio Limunsudan",
  },
  {
    fullName: "Vicente Salazar",
    phone: "09955565443",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Abuno",
    specificAddress: "Purok 7, Sitio Upper Abuno, Salazar Poultry & Farm",
  },
  {
    fullName: "Rowena Mercado",
    phone: "09955565444",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Upper Hinaplanon",
    specificAddress: "Purok 5, Sitio Tambo",
  },
  {
    fullName: "Gregorio Aquino",
    phone: "09955565445",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Bunawan",
    specificAddress: "Purok 3, Sitio Upper Bunawan",
  },
  {
    fullName: "Imelda Corpuz",
    phone: "09955565446",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Tipanoy",
    specificAddress: "Purok 8, Sitio Upper Tipanoy, Corpuz Vegetable Farm",
  },
  {
    fullName: "Ramon Velasquez",
    phone: "09955565447",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Ditucalan",
    specificAddress: "Purok 4, Sitio Upper Ditucalan",
  },
  {
    fullName: "Corazon De Leon",
    phone: "09955565448",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Upper Tominobo",
    specificAddress: "Purok 2, Sitio Fuentes, De Leon Orchard",
  },
  {
    fullName: "Eduardo Pangilinan",
    phone: "09955565449",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Rogongon",
    specificAddress: "Purok 6, Sitio Kalabugao, Pangilinan Farm",
  },
  {
    fullName: "Carmela Santos",
    phone: "09955565450",
    region: "Region X (Northern Mindanao)",
    province: "Lanao del Norte",
    city: "Iligan City",
    barangay: "Kiwalan",
    specificAddress: "Purok 2, Santos Goat & Pasture Farm",
  },
];

// 5. Execute batch registration
async function main() {
  if (!/^\d{6}$/.test(DEFAULT_PIN)) {
    throw new Error("DEFAULT_PIN must be exactly 6 numeric digits.");
  }

  if (DRY_RUN) {
    console.log("DRY RUN — no accounts will be created:\n");
    for (const f of FARMERS_TO_REGISTER) {
      console.log({
        FullName: f.fullName,
        SyntheticEmail: phoneToSyntheticEmail(f.phone),
        ContactNumber: formatPhoneE164(f.phone),
        PIN: f.pin || DEFAULT_PIN,
        FarmLocation: buildFarmLocation(f),
        PayoutConfigured: SEED_PAYOUT,
      });
    }
    console.log(`\nTotal accounts ready: ${FARMERS_TO_REGISTER.length}`);
    return;
  }

  const app = getFirebaseAdmin();
  const adminAuth = getAuth(app);
  const adminDb = getFirestore(app);

  const results = [];

  for (const farmer of FARMERS_TO_REGISTER) {
    const email = phoneToSyntheticEmail(farmer.phone);
    const contactNumber = formatPhoneE164(farmer.phone);
    const pin = farmer.pin || DEFAULT_PIN;
    const farmLocation = buildFarmLocation(farmer);
    const nowIso = new Date().toISOString();

    if (!/^\d{6}$/.test(pin)) {
      console.error(`✖ Skipping ${farmer.fullName}: invalid 6-digit PIN.`);
      continue;
    }

    try {
      let uid;
      let status = "CREATED";

      try {
        const userRecord = await adminAuth.createUser({
          email,
          password: pin,
          displayName: farmer.fullName.trim(),
        });
        uid = userRecord.uid;
      } catch (authErr) {
        if (authErr?.code === "auth/email-already-exists") {
          const existing = await adminAuth.getUserByEmail(email);
          uid = existing.uid;
          status = "ALREADY_EXISTS (Firestore synced)";
        } else {
          throw authErr;
        }
      }

      const farmerDoc = {
        FarmerID: uid,
        FullName: farmer.fullName.trim(),
        ContactNumber: contactNumber,
        FarmLocation: farmLocation,
        PayoutConfigured: SEED_PAYOUT,
        CreatedAt: nowIso,
      };

      await adminDb.collection("Farmers").doc(uid).set(farmerDoc, { merge: true });

      if (SEED_PAYOUT) {
        const payoutDoc = {
          FarmerID: uid,
          Method: "GCash",
          AccountName: farmer.fullName.trim(),
          AccountNumber: contactNumber,
          UpdatedAt: nowIso,
        };

        await adminDb
          .collection("Farmers")
          .doc(uid)
          .collection("private")
          .doc("payout")
          .set(payoutDoc, { merge: true });
      }

      results.push({
        Name: farmer.fullName,
        Phone: contactNumber,
        PIN: pin,
        Payout: SEED_PAYOUT ? "GCash" : "None",
        UID: uid,
        Status: status,
      });

      console.log(`✔ [${status}] ${farmer.fullName} (${contactNumber}) -> ${uid}`);
    } catch (err) {
      console.error(`✖ [FAILED] ${farmer.fullName} (${contactNumber}):`, err.message);
      results.push({
        Name: farmer.fullName,
        Phone: contactNumber,
        PIN: pin,
        Payout: SEED_PAYOUT ? "GCash" : "None",
        UID: "-",
        Status: `FAILED: ${err.message}`,
      });
    }
  }

  console.log("\n=== Registration Summary ===");
  console.table(results);
}

main().catch((err) => {
  console.error("\nScript aborted:", err.message);
  process.exit(1);
});