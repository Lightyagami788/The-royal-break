// server.ts
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import dotenv from "dotenv";
import express from "express";
import { createServer as createViteServer } from "vite";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";

// src/lib/billing.ts
function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
function calculateBillFromSeconds(durationSeconds, hourlyRate, minimumCharge) {
  const safeSeconds = Math.max(0, Math.floor(durationSeconds));
  const raw = safeSeconds * hourlyRate / 3600;
  return round2(Math.max(minimumCharge, raw));
}
function getStationRateForMode(station, playerMode) {
  if (station.category === "PS5") {
    if (playerMode === "4P") {
      return {
        hourlyRate: station.ps5FourPlayerHourlyRate ?? 200,
        minimumCharge: station.ps5FourPlayerMinCharge ?? 60
      };
    }
    return {
      hourlyRate: station.ps5TwoPlayerHourlyRate ?? station.hourlyRate ?? 120,
      minimumCharge: station.ps5TwoPlayerMinCharge ?? station.minimumCharge ?? 40
    };
  }
  return {
    hourlyRate: station.hourlyRate,
    minimumCharge: station.minimumCharge
  };
}

// server.ts
dotenv.config();
var PORT = Number(process.env.PORT || 3e3);
var DATA_DIR = path.resolve(process.cwd(), "data");
var STORE_PATH = path.resolve(DATA_DIR, "royal_break_store.json");
var SESSION_SECRET = process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16 ? process.env.SESSION_SECRET.trim() : crypto.randomBytes(32).toString("hex");
var OWNER_PASSWORD_ENV = (process.env.OWNER_PASSWORD || "").trim();
var RAZORPAY_KEY_ID = (process.env.RAZORPAY_KEY_ID || "").trim();
var RAZORPAY_KEY_SECRET = (process.env.RAZORPAY_KEY_SECRET || "").trim();
var GATEWAY_MODE = RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET ? "live" : "sandbox";
var SANDBOX_HMAC_SECRET = crypto.randomBytes(32).toString("hex");
var TOKEN_TTL_MS = 1e3 * 60 * 60 * 12;
function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}
function verifyPassword(password, salt, expectedHash) {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}
function signToken(user) {
  const payload = {
    uid: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}
function verifyToken(token) {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}
function genId(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}
function genQrToken() {
  return crypto.randomBytes(10).toString("hex");
}
function createInitialStore() {
  const now = Date.now();
  const stations = [
    {
      id: "TBL-P01",
      name: "Pool Table 1",
      number: 1,
      category: "Table",
      subType: "Pool",
      hourlyRate: 100,
      minimumCharge: 30,
      qrToken: "rb-pool-1-a8f29c",
      status: "Available",
      active: true,
      currentSessionId: null,
      imageKey: "pool",
      createdAt: now,
      updatedAt: now
    },
    {
      id: "TBL-P02",
      name: "Pool Table 2",
      number: 2,
      category: "Table",
      subType: "Pool",
      hourlyRate: 100,
      minimumCharge: 30,
      qrToken: "rb-pool-2-d41b7e",
      status: "Available",
      active: true,
      currentSessionId: null,
      imageKey: "pool",
      createdAt: now,
      updatedAt: now
    },
    {
      id: "TBL-RG01",
      name: "Regent Table 1",
      number: 1,
      category: "Table",
      subType: "Regent",
      hourlyRate: 150,
      minimumCharge: 50,
      qrToken: "rb-regent-1-c73e2a",
      status: "Available",
      active: true,
      currentSessionId: null,
      imageKey: "snooker",
      createdAt: now,
      updatedAt: now
    },
    {
      id: "TBL-RY01",
      name: "Royal Table 1",
      number: 1,
      category: "Table",
      subType: "Royal",
      hourlyRate: 200,
      minimumCharge: 75,
      qrToken: "rb-royal-1-f92d4b",
      status: "Available",
      active: true,
      currentSessionId: null,
      imageKey: "snooker",
      createdAt: now,
      updatedAt: now
    },
    {
      id: "PS5-01",
      name: "PS5 Station 1",
      number: 1,
      category: "PS5",
      subType: "PS5",
      hourlyRate: 120,
      minimumCharge: 40,
      ps5TwoPlayerHourlyRate: 120,
      ps5TwoPlayerMinCharge: 40,
      ps5FourPlayerHourlyRate: 200,
      ps5FourPlayerMinCharge: 60,
      qrToken: "rb-ps5-1-b64e8d",
      status: "Available",
      active: true,
      currentSessionId: null,
      imageKey: "ps5",
      createdAt: now,
      updatedAt: now
    },
    {
      id: "PS5-02",
      name: "PS5 Station 2",
      number: 2,
      category: "PS5",
      subType: "PS5",
      hourlyRate: 120,
      minimumCharge: 40,
      ps5TwoPlayerHourlyRate: 120,
      ps5TwoPlayerMinCharge: 40,
      ps5FourPlayerHourlyRate: 200,
      ps5FourPlayerMinCharge: 60,
      qrToken: "rb-ps5-2-e15a3f",
      status: "Out of service",
      active: true,
      currentSessionId: null,
      imageKey: "ps5",
      createdAt: now,
      updatedAt: now
    }
  ];
  const twoHoursAgo = now - 1e3 * 60 * 120;
  const threeHoursAgo = now - 1e3 * 60 * 180;
  const yesterday = now - 1e3 * 60 * 60 * 24;
  const sessions = [
    {
      id: "SES-1001",
      receiptId: "RB-2026-1001",
      stationId: "TBL-P01",
      stationName: "Pool Table 1",
      stationNumber: 1,
      category: "Table",
      subType: "Pool",
      customerName: "Rohan Sharma",
      customerPhone: "",
      state: "ended",
      hourlyRate: 100,
      minimumCharge: 30,
      requestedAt: threeHoursAgo - 6e4,
      approvedAt: threeHoursAgo,
      approvedByUserId: "system-seed",
      approvedByName: "Club Desk",
      rejectedAt: null,
      rejectedByName: null,
      startTime: threeHoursAgo,
      endTime: threeHoursAgo + 1e3 * 60 * 45,
      endedByUserId: "system-seed",
      endedByName: "Club Desk",
      durationSeconds: 45 * 60,
      calculatedBill: 75,
      finalBill: 75,
      amountPaid: 75,
      refundedAmount: 0,
      outstandingBalance: 0,
      paymentMethod: "Cash",
      paymentStatus: "Paid",
      closedAsUnpaid: false
    },
    {
      id: "SES-1002",
      receiptId: "RB-2026-1002",
      stationId: "TBL-RY01",
      stationName: "Royal Table 1",
      stationNumber: 1,
      category: "Table",
      subType: "Royal",
      customerName: "Vikram Singh",
      customerPhone: "",
      state: "ended",
      hourlyRate: 200,
      minimumCharge: 75,
      requestedAt: twoHoursAgo - 6e4,
      approvedAt: twoHoursAgo,
      approvedByUserId: "system-seed",
      approvedByName: "Club Desk",
      rejectedAt: null,
      rejectedByName: null,
      startTime: twoHoursAgo,
      endTime: twoHoursAgo + 1e3 * 60 * 60,
      endedByUserId: "system-seed",
      endedByName: "Club Desk",
      durationSeconds: 60 * 60,
      calculatedBill: 200,
      finalBill: 200,
      amountPaid: 200,
      refundedAmount: 0,
      outstandingBalance: 0,
      paymentMethod: "UPI",
      paymentStatus: "Paid",
      lastTransactionId: "TXN_SEED_RY01",
      closedAsUnpaid: false
    },
    {
      id: "SES-1003",
      receiptId: "RB-2026-1003",
      stationId: "TBL-RG01",
      stationName: "Regent Table 1",
      stationNumber: 1,
      category: "Table",
      subType: "Regent",
      customerName: "Arjun Mehta",
      customerPhone: "",
      state: "ended",
      hourlyRate: 150,
      minimumCharge: 50,
      requestedAt: yesterday - 6e4,
      approvedAt: yesterday,
      approvedByUserId: "system-seed",
      approvedByName: "Club Desk",
      rejectedAt: null,
      rejectedByName: null,
      startTime: yesterday,
      endTime: yesterday + 1e3 * 60 * 30,
      endedByUserId: "system-seed",
      endedByName: "Club Desk",
      durationSeconds: 30 * 60,
      calculatedBill: 75,
      finalBill: 75,
      amountPaid: 75,
      refundedAmount: 0,
      outstandingBalance: 0,
      paymentMethod: "Cash",
      paymentStatus: "Paid",
      closedAsUnpaid: false
    }
  ];
  const payments = [
    {
      id: "PAY-1001",
      receiptId: "RB-2026-1001",
      sessionId: "SES-1001",
      stationId: "TBL-P01",
      stationName: "Pool Table 1",
      category: "Table",
      method: "Cash",
      amount: 75,
      status: "Paid",
      collectedByUserId: "system-seed",
      collectedByName: "Club Desk",
      recordedAt: threeHoursAgo + 1e3 * 60 * 46,
      note: "Sample completed session"
    },
    {
      id: "PAY-1002",
      receiptId: "RB-2026-1002",
      sessionId: "SES-1002",
      stationId: "TBL-RY01",
      stationName: "Royal Table 1",
      category: "Table",
      method: "UPI",
      amount: 200,
      status: "Paid",
      transactionId: "TXN_SEED_RY01",
      gatewayMode: "sandbox",
      collectedByUserId: "system-seed",
      collectedByName: "UPI Gateway",
      recordedAt: twoHoursAgo + 1e3 * 60 * 61,
      note: "Sample completed session"
    },
    {
      id: "PAY-1003",
      receiptId: "RB-2026-1003",
      sessionId: "SES-1003",
      stationId: "TBL-RG01",
      stationName: "Regent Table 1",
      category: "Table",
      method: "Cash",
      amount: 75,
      status: "Paid",
      collectedByUserId: "system-seed",
      collectedByName: "Club Desk",
      recordedAt: yesterday + 1e3 * 60 * 31,
      note: "Sample completed session"
    }
  ];
  const drawerTransactions = [
    {
      id: "DRW-1001",
      type: "opening_balance",
      amount: 2e3,
      expectedBalanceAfter: 2e3,
      actorUserId: "system-seed",
      actorName: "Club Setup",
      actorRole: "owner",
      reason: "Initial opening float in common cash drawer",
      createdAt: yesterday - 1e3 * 60 * 60
    },
    {
      id: "DRW-1002",
      type: "customer_cash",
      amount: 75,
      expectedBalanceAfter: 2075,
      actorUserId: "system-seed",
      actorName: "Club Desk",
      actorRole: "staff",
      reason: "Cash collected for Regent Table 1",
      relatedSessionId: "SES-1003",
      relatedReceiptId: "RB-2026-1003",
      relatedPaymentId: "PAY-1003",
      createdAt: yesterday + 1e3 * 60 * 31
    },
    {
      id: "DRW-1003",
      type: "customer_cash",
      amount: 75,
      expectedBalanceAfter: 2150,
      actorUserId: "system-seed",
      actorName: "Club Desk",
      actorRole: "staff",
      reason: "Cash collected for Pool Table 1",
      relatedSessionId: "SES-1001",
      relatedReceiptId: "RB-2026-1001",
      relatedPaymentId: "PAY-1001",
      createdAt: threeHoursAgo + 1e3 * 60 * 46
    }
  ];
  const activityLogs = [
    {
      id: "LOG-1001",
      actorUserId: "system-seed",
      actorName: "System",
      actorRole: "system",
      action: "Club Initialized",
      details: "Loaded 4 tables (Pool 1, Pool 2, Regent 1, Royal 1) and 2 PS5 stations.",
      createdAt: now
    }
  ];
  return {
    version: 1,
    settings: {
      clubName: "The Royal Break",
      upiVpa: "theroyalbreak@upi",
      address: "Main Lounge Floor, Snooker & Gaming Club",
      phone: "+91 98000 00000"
    },
    users: [],
    stations,
    sessions,
    payments,
    drawerTransactions,
    activityLogs,
    ownerAlerts: [],
    pendingUpiOrders: [],
    counters: {
      receipt: 1003,
      session: 1003
    }
  };
}
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}
function loadStore() {
  ensureDataDir();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.stations) && Array.isArray(parsed.sessions)) {
        return parsed;
      }
    } catch (err) {
      console.error("Failed to read store file, creating fresh store:", err);
    }
  }
  const initial = createInitialStore();
  saveStore(initial);
  return initial;
}
function saveStore(data) {
  ensureDataDir();
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, STORE_PATH);
}
var store = loadStore();
function nextSessionId() {
  store.counters.session += 1;
  return `SES-${store.counters.session}`;
}
function nextReceiptId() {
  store.counters.receipt += 1;
  const year = (/* @__PURE__ */ new Date()).getFullYear();
  return `RB-${year}-${store.counters.receipt}`;
}
function logActivity(entry) {
  store.activityLogs.unshift({
    id: genId("LOG"),
    createdAt: Date.now(),
    ...entry
  });
  if (store.activityLogs.length > 500) {
    store.activityLogs.length = 500;
  }
}
function addOwnerAlert(entry) {
  store.ownerAlerts.unshift({
    id: genId("ALT"),
    createdAt: Date.now(),
    acknowledged: false,
    ...entry
  });
  if (store.ownerAlerts.length > 100) {
    store.ownerAlerts.length = 100;
  }
}
function getExpectedCashBalance() {
  let opening = 0;
  let customerCash = 0;
  let cashAdded = 0;
  let cashWithdrawals = 0;
  let cashRefunds = 0;
  for (const tx of store.drawerTransactions) {
    if (tx.type === "opening_balance") opening += tx.amount;
    else if (tx.type === "customer_cash") customerCash += tx.amount;
    else if (tx.type === "owner_add") cashAdded += tx.amount;
    else if (tx.type === "expense_withdrawal") cashWithdrawals += Math.abs(tx.amount);
    else if (tx.type === "cash_refund") cashRefunds += Math.abs(tx.amount);
  }
  return round2(opening + customerCash + cashAdded - cashWithdrawals - cashRefunds);
}
function buildDrawerSummary() {
  let openingBalance = 0;
  let customerCashCollected = 0;
  let cashAdded = 0;
  let cashWithdrawals = 0;
  let cashRefunds = 0;
  let lastActualCashBalance = null;
  let lastDiscrepancy = null;
  let lastReconciledAt = null;
  const sorted = [...store.drawerTransactions].sort((a, b) => b.createdAt - a.createdAt);
  for (const tx of sorted) {
    if (tx.type === "opening_balance") openingBalance += tx.amount;
    else if (tx.type === "customer_cash") customerCashCollected += tx.amount;
    else if (tx.type === "owner_add") cashAdded += tx.amount;
    else if (tx.type === "expense_withdrawal") cashWithdrawals += Math.abs(tx.amount);
    else if (tx.type === "cash_refund") cashRefunds += Math.abs(tx.amount);
    else if (tx.type === "reconciliation" && lastReconciledAt === null) {
      lastActualCashBalance = tx.actualCounted ?? null;
      lastDiscrepancy = tx.discrepancy ?? null;
      lastReconciledAt = tx.createdAt;
    }
  }
  return {
    openingBalance: round2(openingBalance),
    customerCashCollected: round2(customerCashCollected),
    cashAdded: round2(cashAdded),
    cashWithdrawals: round2(cashWithdrawals),
    cashRefunds: round2(cashRefunds),
    expectedCashBalance: round2(
      openingBalance + customerCashCollected + cashAdded - cashWithdrawals - cashRefunds
    ),
    lastActualCashBalance,
    lastDiscrepancy,
    lastReconciledAt,
    transactions: sorted
  };
}
function toPublicStation(st) {
  return {
    id: st.id,
    name: st.name,
    number: st.number,
    category: st.category,
    subType: st.subType,
    hourlyRate: st.hourlyRate,
    minimumCharge: st.minimumCharge,
    ps5TwoPlayerHourlyRate: st.ps5TwoPlayerHourlyRate,
    ps5TwoPlayerMinCharge: st.ps5TwoPlayerMinCharge,
    ps5FourPlayerHourlyRate: st.ps5FourPlayerHourlyRate,
    ps5FourPlayerMinCharge: st.ps5FourPlayerMinCharge,
    status: st.status,
    active: st.active,
    currentSessionId: st.currentSessionId,
    imageKey: st.imageKey
  };
}
function hasOwnerAccount() {
  return store.users.some((u) => u.role === "owner" && u.active);
}
function getEffectivePaymentSummary(session) {
  const sessionPayments = store.payments.filter((p) => p.sessionId === session.id);
  let grossPaid = 0;
  let refunded = 0;
  let hasCash = false;
  let hasUpi = false;
  for (const p of sessionPayments) {
    grossPaid += p.amount;
    if (p.method === "Cash") hasCash = true;
    if (p.method === "UPI") hasUpi = true;
    if (p.status === "Refunded") {
      refunded += p.amount;
    }
  }
  grossPaid = round2(grossPaid);
  refunded = round2(refunded);
  const netPaid = round2(Math.max(0, grossPaid - refunded));
  const outstanding = round2(Math.max(0, session.finalBill - netPaid));
  let paymentMethod = "None";
  if (hasCash && hasUpi) paymentMethod = "Split";
  else if (hasUpi) paymentMethod = "UPI";
  else if (hasCash) paymentMethod = "Cash";
  let paymentStatus = "Pending";
  if (refunded > 0 && netPaid <= 0 && grossPaid >= session.finalBill && session.finalBill > 0) {
    paymentStatus = "Refunded";
  } else if (session.finalBill > 0 && netPaid >= session.finalBill - 0.01) {
    paymentStatus = "Paid";
  } else if (netPaid > 0 && netPaid < session.finalBill - 0.01) {
    paymentStatus = "Partially paid";
  } else if (session.closedAsUnpaid) {
    paymentStatus = "Unpaid";
  } else {
    paymentStatus = "Pending";
  }
  return {
    paymentStatus,
    paymentMethod,
    amountPaid: netPaid,
    refundedAmount: refunded,
    outstandingBalance: outstanding
  };
}
function recalculateSessionBillLive(session, nowMs) {
  if (session.state === "active" && session.startTime !== null) {
    const secs = Math.max(0, Math.floor((nowMs - session.startTime) / 1e3));
    const est = calculateBillFromSeconds(secs, session.hourlyRate, session.minimumCharge);
    return {
      ...session,
      durationSeconds: secs,
      calculatedBill: est,
      finalBill: est,
      outstandingBalance: round2(Math.max(0, est - session.amountPaid))
    };
  }
  return session;
}
function buildFinancialReport(fromTs, toTs, rangeLabel) {
  const inRangePayments = store.payments.filter(
    (p) => p.recordedAt >= fromTs && p.recordedAt <= toTs
  );
  const inRangeSessions = store.sessions.filter((s) => {
    const ts = s.endTime || s.startTime || s.requestedAt;
    return ts >= fromTs && ts <= toTs;
  });
  let totalCashCollections = 0;
  let totalUpiCollections = 0;
  let totalRefunds = 0;
  const staffMap = /* @__PURE__ */ new Map();
  const dailyMap = /* @__PURE__ */ new Map();
  const refunds = [];
  for (const p of inRangePayments) {
    const dayKey = new Date(p.recordedAt).toLocaleDateString("en-CA");
    const dayEntry = dailyMap.get(dayKey) || { date: dayKey, cash: 0, upi: 0, total: 0 };
    if (p.method === "Cash") {
      totalCashCollections += p.amount;
      dayEntry.cash += p.amount;
    } else {
      totalUpiCollections += p.amount;
      dayEntry.upi += p.amount;
    }
    dayEntry.total += p.amount;
    dailyMap.set(dayKey, dayEntry);
    if (p.status === "Refunded") {
      totalRefunds += p.amount;
      refunds.push(p);
    }
    const actorKey = p.collectedByUserId || p.collectedByName || "gateway";
    const existingStaff = staffMap.get(actorKey) || {
      userId: actorKey,
      staffName: p.collectedByName || "UPI Gateway",
      cashCollected: 0,
      upiVerified: 0,
      total: 0,
      count: 0
    };
    if (p.method === "Cash") existingStaff.cashCollected += p.amount;
    else existingStaff.upiVerified += p.amount;
    existingStaff.total += p.amount;
    existingStaff.count += 1;
    staffMap.set(actorKey, existingStaff);
  }
  let outstandingUnpaidBills = 0;
  let unpaidSessionCount = 0;
  let completedGamesCount = 0;
  const revenueByCategory = { Table: 0, PS5: 0 };
  const stationMap = /* @__PURE__ */ new Map();
  for (const st of store.stations) {
    stationMap.set(st.id, {
      stationId: st.id,
      stationName: st.name,
      category: st.category,
      sessions: 0,
      collected: 0,
      outstanding: 0
    });
  }
  for (const s of inRangeSessions) {
    if (s.state === "ended") {
      completedGamesCount += 1;
      const entry = stationMap.get(s.stationId) || {
        stationId: s.stationId,
        stationName: s.stationName,
        category: s.category,
        sessions: 0,
        collected: 0,
        outstanding: 0
      };
      entry.sessions += 1;
      entry.collected = round2(entry.collected + s.amountPaid);
      if (s.outstandingBalance > 0.01) {
        entry.outstanding = round2(entry.outstanding + s.outstandingBalance);
        outstandingUnpaidBills += s.outstandingBalance;
        unpaidSessionCount += 1;
      }
      stationMap.set(s.stationId, entry);
      revenueByCategory[s.category] = round2(revenueByCategory[s.category] + s.amountPaid);
    }
  }
  const activeGamesCount = store.sessions.filter((s) => s.state === "active").length;
  const waitingRequestsCount = store.sessions.filter((s) => s.state === "waiting_approval").length;
  const totalCollectedRevenue = round2(totalCashCollections + totalUpiCollections);
  const cashDrawerDiscrepancies = store.drawerTransactions.filter(
    (t) => t.type === "reconciliation" && t.createdAt >= fromTs && t.createdAt <= toTs && Math.abs(t.discrepancy || 0) > 1e-3
  );
  return {
    rangeLabel,
    fromTs,
    toTs,
    totalCollectedRevenue,
    totalCashCollections: round2(totalCashCollections),
    totalUpiCollections: round2(totalUpiCollections),
    totalRefunds: round2(totalRefunds),
    netCollectedRevenue: round2(totalCollectedRevenue - totalRefunds),
    outstandingUnpaidBills: round2(outstandingUnpaidBills),
    unpaidSessionCount,
    completedGamesCount,
    activeGamesCount,
    waitingRequestsCount,
    revenueByCategory,
    revenueByStation: Array.from(stationMap.values()),
    staffCollections: Array.from(staffMap.values()).map((sc) => ({
      ...sc,
      cashCollected: round2(sc.cashCollected),
      upiVerified: round2(sc.upiVerified),
      total: round2(sc.total)
    })),
    dailyTrend: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({
      ...d,
      cash: round2(d.cash),
      upi: round2(d.upi),
      total: round2(d.total)
    })),
    refunds: refunds.sort((a, b) => (b.refundedAt || b.recordedAt) - (a.refundedAt || a.recordedAt)),
    cashDrawerDiscrepancies: cashDrawerDiscrepancies.sort((a, b) => b.createdAt - a.createdAt)
  };
}
var app = express();
app.use(express.json({ limit: "1mb" }));
var server = http.createServer(app);
var wss = new WebSocketServer({ server, path: "/ws" });
function broadcastEvent(eventType, payload, audience = "all") {
  const message = JSON.stringify({ type: eventType, serverTime: Date.now(), ...payload });
  wss.clients.forEach((client) => {
    const ws = client;
    if (ws.readyState !== WebSocket.OPEN) return;
    if (audience === "owner" && ws.role !== "owner") return;
    if (audience === "staff_and_owner" && ws.role !== "owner" && ws.role !== "staff") return;
    ws.send(message);
  });
}
function broadcastStationsUpdate() {
  broadcastEvent(
    "stations:updated",
    { stations: store.stations.map(toPublicStation) },
    "all"
  );
}
function broadcastSessionUpdate(session) {
  broadcastEvent("session:updated", { session }, "all");
}
wss.on("connection", (ws) => {
  ws.role = "customer";
  ws.send(
    JSON.stringify({
      type: "init",
      serverTime: Date.now(),
      stations: store.stations.map(toPublicStation)
    })
  );
  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg.type === "auth" && typeof msg.token === "string") {
        const verified = verifyToken(msg.token);
        if (verified) {
          const user = store.users.find((u) => u.id === verified.uid && u.active);
          if (user || verified.uid === "env-owner" && OWNER_PASSWORD_ENV) {
            ws.role = verified.role;
            ws.userId = verified.uid;
            ws.send(JSON.stringify({ type: "auth:ok", role: verified.role }));
          }
        }
      } else if (msg.type === "logout") {
        ws.role = "customer";
        ws.userId = void 0;
      }
    } catch {
    }
  });
});
function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }
  const token = header.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: "Session expired or invalid token." });
    return;
  }
  if (payload.uid === "env-owner" && OWNER_PASSWORD_ENV) {
    req.auth = {
      id: "env-owner",
      username: payload.username,
      displayName: payload.displayName,
      role: "owner"
    };
    next();
    return;
  }
  const user = store.users.find((u) => u.id === payload.uid && u.active);
  if (!user) {
    res.status(401).json({ error: "Account is inactive or removed." });
    return;
  }
  req.auth = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    email: user.email
  };
  next();
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      res.status(403).json({ error: "You do not have permission for this action." });
      return;
    }
    next();
  };
}
app.get("/api/public/info", (_req, res) => {
  res.json({
    clubName: store.settings.clubName,
    upiVpa: store.settings.upiVpa,
    address: store.settings.address,
    phone: store.settings.phone,
    gatewayMode: GATEWAY_MODE,
    needsOwnerSetup: !hasOwnerAccount() && !OWNER_PASSWORD_ENV,
    ownerEnvManaged: Boolean(OWNER_PASSWORD_ENV),
    serverTime: Date.now(),
    stations: store.stations.filter((s) => s.active).map(toPublicStation)
  });
});
app.get("/api/time", (_req, res) => {
  res.json({ serverTime: Date.now() });
});
app.get("/api/public/station/:id", (req, res) => {
  const id = String(req.params.id || "").trim();
  const token = typeof req.query.token === "string" ? req.query.token.trim() : "";
  const station = store.stations.find((s) => s.id.toLowerCase() === id.toLowerCase());
  if (!station) {
    res.status(404).json({ error: "Table or PS5 station not found." });
    return;
  }
  if (!station.active) {
    res.status(400).json({ error: "This station is currently deactivated." });
    return;
  }
  const tokenVerified = token ? station.qrToken === token : false;
  let currentSession = null;
  if (station.currentSessionId) {
    const found = store.sessions.find((s) => s.id === station.currentSessionId);
    if (found) currentSession = recalculateSessionBillLive(found, Date.now());
  }
  res.json({
    serverTime: Date.now(),
    station: toPublicStation(station),
    qrVerified: tokenVerified,
    currentSession
  });
});
app.get("/api/public/sessions/:id", (req, res) => {
  const id = String(req.params.id || "").trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: "Session not found." });
    return;
  }
  const payments = store.payments.filter((p) => p.sessionId === session.id);
  res.json({
    serverTime: Date.now(),
    session: recalculateSessionBillLive(session, Date.now()),
    payments
  });
});
var requestGameSchema = z.object({
  stationId: z.string().min(2).max(40),
  qrToken: z.string().max(80).optional(),
  playerMode: z.enum(["2P", "4P"]).optional(),
  customerName: z.string().max(80).optional(),
  customerPhone: z.string().max(24).optional()
});
app.post("/api/public/sessions/request", (req, res) => {
  const parsed = requestGameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request details." });
    return;
  }
  const { stationId, qrToken, playerMode, customerName, customerPhone } = parsed.data;
  const station = store.stations.find((s) => s.id === stationId);
  if (!station || !station.active) {
    res.status(404).json({ error: "Station not found or inactive." });
    return;
  }
  if (qrToken && station.qrToken !== qrToken) {
    res.status(400).json({ error: "QR code does not match this station. Please re-scan." });
    return;
  }
  if (station.status === "Out of service") {
    res.status(400).json({ error: "This station is currently out of service." });
    return;
  }
  if (station.currentSessionId || station.status !== "Available") {
    res.status(409).json({
      error: `This station is currently "${station.status}". Please check with the desk.`,
      currentSessionId: station.currentSessionId
    });
    return;
  }
  const chosenMode = station.category === "PS5" ? playerMode || "2P" : void 0;
  const rates = getStationRateForMode(station, chosenMode);
  const now = Date.now();
  const sessionId = nextSessionId();
  const receiptId = nextReceiptId();
  const newSession = {
    id: sessionId,
    receiptId,
    stationId: station.id,
    stationName: station.name,
    stationNumber: station.number,
    category: station.category,
    subType: station.subType,
    playerMode: chosenMode,
    customerName: (customerName || "").trim() || "Walk-in Guest",
    customerPhone: (customerPhone || "").trim(),
    state: "waiting_approval",
    hourlyRate: rates.hourlyRate,
    minimumCharge: rates.minimumCharge,
    requestedAt: now,
    approvedAt: null,
    approvedByUserId: null,
    approvedByName: null,
    rejectedAt: null,
    rejectedByName: null,
    startTime: null,
    endTime: null,
    endedByUserId: null,
    endedByName: null,
    durationSeconds: 0,
    calculatedBill: rates.minimumCharge,
    finalBill: rates.minimumCharge,
    amountPaid: 0,
    refundedAmount: 0,
    outstandingBalance: rates.minimumCharge,
    paymentMethod: "None",
    paymentStatus: "Pending",
    closedAsUnpaid: false
  };
  store.sessions.unshift(newSession);
  station.status = "Waiting for approval";
  station.currentSessionId = sessionId;
  station.updatedAt = now;
  logActivity({
    actorUserId: "customer",
    actorName: newSession.customerName,
    actorRole: "customer",
    action: "Game Requested",
    details: `Requested ${station.name}${chosenMode ? ` (${chosenMode})` : ""} at \u20B9${rates.hourlyRate}/hr (min \u20B9${rates.minimumCharge}).`,
    stationId: station.id,
    stationName: station.name,
    sessionId
  });
  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(newSession);
  broadcastEvent("request:created", { session: newSession }, "staff_and_owner");
  res.status(201).json({ serverTime: now, session: newSession, station: toPublicStation(station) });
});
app.post("/api/public/sessions/:id/end", (req, res) => {
  const id = String(req.params.id || "").trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: "Session not found." });
    return;
  }
  if (session.state !== "active" || session.startTime === null) {
    res.status(400).json({ error: "Only an active game session can be ended." });
    return;
  }
  const now = Date.now();
  const durationSeconds = Math.max(0, Math.floor((now - session.startTime) / 1e3));
  const finalBill = calculateBillFromSeconds(
    durationSeconds,
    session.hourlyRate,
    session.minimumCharge
  );
  session.state = "ended";
  session.endTime = now;
  session.endedByUserId = "customer";
  session.endedByName = session.customerName || "Customer";
  session.durationSeconds = durationSeconds;
  session.calculatedBill = finalBill;
  session.finalBill = finalBill;
  const summary = getEffectivePaymentSummary(session);
  Object.assign(session, summary);
  const station = store.stations.find((s) => s.id === session.stationId);
  if (station) {
    station.status = summary.outstandingBalance > 0.01 ? "Payment pending" : "Available";
    station.currentSessionId = summary.outstandingBalance > 0.01 ? session.id : null;
    station.updatedAt = now;
  }
  logActivity({
    actorUserId: "customer",
    actorName: session.customerName || "Customer",
    actorRole: "customer",
    action: "Game Ended",
    details: `Ended ${session.stationName} after ${durationSeconds}s. Final bill: \u20B9${finalBill.toFixed(2)}.`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id
  });
  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.json({ serverTime: now, session });
});
app.post("/api/payments/upi/create-order", async (req, res) => {
  const schema = z.object({
    sessionId: z.string().min(2).max(40),
    amount: z.number().positive().max(2e5).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid payment order request." });
    return;
  }
  const session = store.sessions.find((s) => s.id === parsed.data.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found." });
    return;
  }
  if (session.state !== "ended") {
    res.status(400).json({ error: "Please end the game before paying." });
    return;
  }
  const summary = getEffectivePaymentSummary(session);
  if (summary.outstandingBalance <= 0.01) {
    res.status(409).json({ error: "This bill is already fully paid." });
    return;
  }
  const requestedAmount = parsed.data.amount ? round2(Math.min(parsed.data.amount, summary.outstandingBalance)) : summary.outstandingBalance;
  const amountPaise = Math.round(requestedAmount * 100);
  if (GATEWAY_MODE === "live") {
    try {
      const authHeader = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString("base64");
      const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          Authorization: `Basic ${authHeader}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: "INR",
          receipt: session.receiptId,
          notes: {
            sessionId: session.id,
            stationName: session.stationName
          }
        })
      });
      if (!rzpRes.ok) {
        const errText = await rzpRes.text();
        console.error("Razorpay order error:", errText);
        res.status(502).json({ error: "Payment gateway could not create UPI order." });
        return;
      }
      const orderData = await rzpRes.json();
      store.pendingUpiOrders.push({
        orderId: orderData.id,
        sessionId: session.id,
        amount: requestedAmount,
        amountPaise: orderData.amount,
        mode: "live",
        createdAt: Date.now(),
        consumed: false
      });
      saveStore(store);
      res.json({
        mode: "live",
        keyId: RAZORPAY_KEY_ID,
        orderId: orderData.id,
        amount: requestedAmount,
        amountPaise: orderData.amount,
        currency: "INR",
        upiVpa: store.settings.upiVpa,
        receiptId: session.receiptId
      });
      return;
    } catch (err) {
      console.error("Razorpay network failure:", err);
      res.status(502).json({ error: "Could not reach UPI payment gateway." });
      return;
    }
  }
  const orderId = `order_sbx_${crypto.randomBytes(6).toString("hex")}`;
  store.pendingUpiOrders.push({
    orderId,
    sessionId: session.id,
    amount: requestedAmount,
    amountPaise,
    mode: "sandbox",
    createdAt: Date.now(),
    consumed: false
  });
  saveStore(store);
  res.json({
    mode: "sandbox",
    orderId,
    amount: requestedAmount,
    amountPaise,
    currency: "INR",
    upiVpa: store.settings.upiVpa,
    receiptId: session.receiptId
  });
});
app.post("/api/payments/upi/sandbox-authorize", (req, res) => {
  if (GATEWAY_MODE !== "sandbox") {
    res.status(403).json({ error: "Sandbox authorization is disabled in live gateway mode." });
    return;
  }
  const schema = z.object({
    orderId: z.string().min(4).max(80)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid order ID." });
    return;
  }
  const order = store.pendingUpiOrders.find((o) => o.orderId === parsed.data.orderId);
  if (!order || order.mode !== "sandbox" || order.consumed) {
    res.status(404).json({ error: "Pending sandbox order not found or already used." });
    return;
  }
  const paymentId = `pay_sbx_${crypto.randomBytes(6).toString("hex")}`;
  const signature = crypto.createHmac("sha256", SANDBOX_HMAC_SECRET).update(`${order.orderId}|${paymentId}`).digest("hex");
  res.json({
    orderId: order.orderId,
    paymentId,
    signature
  });
});
app.post("/api/payments/upi/verify", (req, res) => {
  const schema = z.object({
    sessionId: z.string().min(2).max(40),
    orderId: z.string().min(4).max(120),
    paymentId: z.string().min(4).max(120),
    signature: z.string().min(16).max(200)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Incomplete payment verification payload." });
    return;
  }
  const { sessionId, orderId, paymentId, signature } = parsed.data;
  const order = store.pendingUpiOrders.find(
    (o) => o.orderId === orderId && o.sessionId === sessionId
  );
  if (!order) {
    res.status(404).json({ error: "UPI order not found for this session." });
    return;
  }
  if (order.consumed) {
    res.status(409).json({ error: "This payment order has already been processed." });
    return;
  }
  if (store.payments.some((p) => p.transactionId === paymentId)) {
    res.status(409).json({ error: "Duplicate transaction ID detected." });
    return;
  }
  const secret = order.mode === "live" ? RAZORPAY_KEY_SECRET : SANDBOX_HMAC_SECRET;
  const expectedSig = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  const sigBuf = Buffer.from(signature, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    res.status(400).json({ error: "UPI payment signature verification failed." });
    return;
  }
  const session = store.sessions.find((s) => s.id === sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found." });
    return;
  }
  const summaryBefore = getEffectivePaymentSummary(session);
  const settledAmount = round2(Math.min(order.amount, summaryBefore.outstandingBalance));
  if (settledAmount <= 0) {
    order.consumed = true;
    saveStore(store);
    res.status(409).json({ error: "Bill is already settled." });
    return;
  }
  const now = Date.now();
  order.consumed = true;
  const payment = {
    id: genId("PAY"),
    receiptId: session.receiptId,
    sessionId: session.id,
    stationId: session.stationId,
    stationName: session.stationName,
    category: session.category,
    method: "UPI",
    amount: settledAmount,
    status: "Paid",
    transactionId: paymentId,
    gatewayOrderId: orderId,
    gatewayMode: order.mode,
    collectedByUserId: "upi-gateway",
    collectedByName: order.mode === "live" ? "Razorpay UPI" : "UPI Gateway (Test)",
    recordedAt: now
  };
  store.payments.unshift(payment);
  session.lastTransactionId = paymentId;
  const summaryAfter = getEffectivePaymentSummary(session);
  Object.assign(session, summaryAfter);
  if (summaryAfter.outstandingBalance <= 0.01) {
    session.closedAsUnpaid = false;
  }
  const station = store.stations.find((s) => s.id === session.stationId);
  if (station && station.currentSessionId === session.id && summaryAfter.outstandingBalance <= 0.01) {
    station.status = "Available";
    station.currentSessionId = null;
    station.updatedAt = now;
  }
  logActivity({
    actorUserId: "upi-gateway",
    actorName: payment.collectedByName,
    actorRole: "system",
    action: "UPI Payment Verified",
    details: `Verified \u20B9${settledAmount.toFixed(2)} for ${session.stationName} (${paymentId}).`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id
  });
  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.json({
    serverTime: now,
    payment,
    session
  });
});
app.post("/api/auth/setup-owner", (req, res) => {
  if (OWNER_PASSWORD_ENV) {
    res.status(409).json({
      error: "Owner password is managed via environment secret OWNER_PASSWORD."
    });
    return;
  }
  if (hasOwnerAccount()) {
    res.status(409).json({ error: "Main admin account is already set up." });
    return;
  }
  const schema = z.object({
    username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._@-]+$/),
    displayName: z.string().trim().min(2).max(60),
    password: z.string().min(6).max(128)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Provide a valid username (3+ chars), display name, and password (6+ chars)."
    });
    return;
  }
  const { salt, hash } = hashPassword(parsed.data.password);
  const now = Date.now();
  const owner = {
    id: "owner-main",
    username: parsed.data.username.toLowerCase(),
    displayName: parsed.data.displayName,
    role: "owner",
    email: parsed.data.username.includes("@") ? parsed.data.username.toLowerCase() : void 0,
    passwordSalt: salt,
    passwordHash: hash,
    active: true,
    createdAt: now,
    lastLoginAt: now
  };
  store.users.push(owner);
  logActivity({
    actorUserId: owner.id,
    actorName: owner.displayName,
    actorRole: "owner",
    action: "Owner Account Created",
    details: `Main admin account (${owner.username}) claimed during initial setup.`
  });
  saveStore(store);
  const token = signToken(owner);
  res.status(201).json({
    token,
    user: {
      id: owner.id,
      username: owner.username,
      displayName: owner.displayName,
      role: owner.role,
      email: owner.email
    }
  });
});
app.post("/api/auth/login", (req, res) => {
  const schema = z.object({
    username: z.string().trim().min(1).max(80),
    password: z.string().min(1).max(128)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Username and password are required." });
    return;
  }
  const normalized = parsed.data.username.toLowerCase();
  if (OWNER_PASSWORD_ENV && (normalized === "owner" || normalized === "admin")) {
    const a = Buffer.from(parsed.data.password, "utf8");
    const b = Buffer.from(OWNER_PASSWORD_ENV, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      const envOwner = {
        id: "env-owner",
        username: normalized,
        displayName: "Club Owner",
        role: "owner",
        passwordSalt: "",
        passwordHash: "",
        active: true,
        createdAt: Date.now(),
        lastLoginAt: Date.now()
      };
      const token2 = signToken(envOwner);
      res.json({
        token: token2,
        user: {
          id: envOwner.id,
          username: envOwner.username,
          displayName: envOwner.displayName,
          role: envOwner.role
        }
      });
      return;
    }
  }
  const user = store.users.find((u) => u.username.toLowerCase() === normalized);
  if (!user || !user.active) {
    res.status(401).json({ error: "Invalid credentials or account deactivated." });
    return;
  }
  if (!verifyPassword(parsed.data.password, user.passwordSalt, user.passwordHash)) {
    res.status(401).json({ error: "Invalid credentials." });
    return;
  }
  user.lastLoginAt = Date.now();
  saveStore(store);
  const token = signToken(user);
  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      email: user.email
    }
  });
});
app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ user: req.auth });
});
app.get("/api/admin/overview", requireAuth, requireRole("owner", "staff"), (req, res) => {
  const now = Date.now();
  const isOwner = req.auth.role === "owner";
  const startOfDay = /* @__PURE__ */ new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const todayFrom = startOfDay.getTime();
  const liveSessions = store.sessions.map((s) => recalculateSessionBillLive(s, now));
  const pendingRequests = liveSessions.filter((s) => s.state === "waiting_approval");
  const activeSessions = liveSessions.filter((s) => s.state === "active");
  const paymentPendingSessions = liveSessions.filter(
    (s) => s.state === "ended" && s.outstandingBalance > 0.01 && !s.closedAsUnpaid
  );
  const unpaidSessions = liveSessions.filter(
    (s) => s.state === "ended" && s.closedAsUnpaid && s.outstandingBalance > 0.01
  );
  const myTodayCash = round2(
    store.payments.filter(
      (p) => p.recordedAt >= todayFrom && p.method === "Cash" && p.collectedByUserId === req.auth.id && p.status !== "Refunded"
    ).reduce((sum, p) => sum + p.amount, 0)
  );
  const todayUpiTotal = round2(
    store.payments.filter((p) => p.recordedAt >= todayFrom && p.method === "UPI" && p.status !== "Refunded").reduce((sum, p) => sum + p.amount, 0)
  );
  const responsePayload = {
    serverTime: now,
    stations: store.stations.map(
      (st) => isOwner ? st : toPublicStation(st)
    ),
    pendingRequests,
    activeSessions,
    paymentPendingSessions,
    unpaidSessions,
    recentSessions: liveSessions.slice(0, isOwner ? 100 : 40),
    recentPayments: store.payments.slice(0, isOwner ? 120 : 30),
    staffSummary: {
      myTodayCash,
      todayUpiTotal,
      pendingRequestsCount: pendingRequests.length,
      activeGamesCount: activeSessions.length
    },
    settings: {
      clubName: store.settings.clubName,
      upiVpa: store.settings.upiVpa,
      address: store.settings.address,
      phone: store.settings.phone,
      gatewayMode: GATEWAY_MODE
    }
  };
  if (isOwner) {
    responsePayload.drawer = buildDrawerSummary();
    responsePayload.staff = store.users.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      active: u.active,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt
    }));
    responsePayload.activityLogs = store.activityLogs.slice(0, 150);
    responsePayload.ownerAlerts = store.ownerAlerts.slice(0, 50);
    responsePayload.todayReport = buildFinancialReport(todayFrom, now + 6e4, "Today");
  }
  res.json(responsePayload);
});
app.post("/api/admin/sessions/:id/approve", requireAuth, requireRole("owner", "staff"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: "Session request not found." });
    return;
  }
  if (session.state !== "waiting_approval") {
    res.status(400).json({ error: "Only waiting requests can be approved." });
    return;
  }
  const station = store.stations.find((s) => s.id === session.stationId);
  if (!station) {
    res.status(404).json({ error: "Associated station not found." });
    return;
  }
  const otherActive = store.sessions.find(
    (s) => s.id !== session.id && s.stationId === station.id && s.state === "active"
  );
  if (otherActive) {
    res.status(409).json({ error: "Another session is already active on this station." });
    return;
  }
  const now = Date.now();
  session.state = "active";
  session.approvedAt = now;
  session.approvedByUserId = req.auth.id;
  session.approvedByName = req.auth.displayName;
  session.startTime = now;
  station.status = "Occupied";
  station.currentSessionId = session.id;
  station.updatedAt = now;
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Game Approved",
    details: `Approved ${session.stationName}${session.playerMode ? ` (${session.playerMode})` : ""} for ${session.customerName}. Timer started.`,
    stationId: station.id,
    stationName: station.name,
    sessionId: session.id
  });
  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.json({ serverTime: now, session, station });
});
app.post("/api/admin/sessions/:id/reject", requireAuth, requireRole("owner", "staff"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 160) : "";
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: "Session request not found." });
    return;
  }
  if (session.state !== "waiting_approval") {
    res.status(400).json({ error: "Only waiting requests can be rejected." });
    return;
  }
  const now = Date.now();
  session.state = "rejected";
  session.rejectedAt = now;
  session.rejectedByName = req.auth.displayName;
  session.rejectionReason = reason || "Declined by club desk";
  session.outstandingBalance = 0;
  const station = store.stations.find((s) => s.id === session.stationId);
  if (station && station.currentSessionId === session.id) {
    station.status = "Available";
    station.currentSessionId = null;
    station.updatedAt = now;
  }
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Game Rejected",
    details: `Rejected ${session.stationName} request from ${session.customerName}. Reason: ${session.rejectionReason}`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id
  });
  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.json({ serverTime: now, session });
});
app.post("/api/admin/sessions/start-walkin", requireAuth, requireRole("owner", "staff"), (req, res) => {
  const schema = z.object({
    stationId: z.string().min(2).max(40),
    playerMode: z.enum(["2P", "4P"]).optional(),
    customerName: z.string().max(80).optional(),
    customerPhone: z.string().max(24).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid walk-in session details." });
    return;
  }
  const station = store.stations.find((s) => s.id === parsed.data.stationId);
  if (!station || !station.active) {
    res.status(404).json({ error: "Station not found or deactivated." });
    return;
  }
  if (station.status !== "Available" || station.currentSessionId) {
    res.status(409).json({ error: `Station is currently "${station.status}".` });
    return;
  }
  const chosenMode = station.category === "PS5" ? parsed.data.playerMode || "2P" : void 0;
  const rates = getStationRateForMode(station, chosenMode);
  const now = Date.now();
  const sessionId = nextSessionId();
  const receiptId = nextReceiptId();
  const session = {
    id: sessionId,
    receiptId,
    stationId: station.id,
    stationName: station.name,
    stationNumber: station.number,
    category: station.category,
    subType: station.subType,
    playerMode: chosenMode,
    customerName: (parsed.data.customerName || "").trim() || "Walk-in Guest",
    customerPhone: (parsed.data.customerPhone || "").trim(),
    state: "active",
    hourlyRate: rates.hourlyRate,
    minimumCharge: rates.minimumCharge,
    requestedAt: now,
    approvedAt: now,
    approvedByUserId: req.auth.id,
    approvedByName: req.auth.displayName,
    rejectedAt: null,
    rejectedByName: null,
    startTime: now,
    endTime: null,
    endedByUserId: null,
    endedByName: null,
    durationSeconds: 0,
    calculatedBill: rates.minimumCharge,
    finalBill: rates.minimumCharge,
    amountPaid: 0,
    refundedAmount: 0,
    outstandingBalance: rates.minimumCharge,
    paymentMethod: "None",
    paymentStatus: "Pending",
    closedAsUnpaid: false
  };
  store.sessions.unshift(session);
  station.status = "Occupied";
  station.currentSessionId = session.id;
  station.updatedAt = now;
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Walk-in Session Started",
    details: `Started ${station.name}${chosenMode ? ` (${chosenMode})` : ""} for ${session.customerName}.`,
    stationId: station.id,
    stationName: station.name,
    sessionId: session.id
  });
  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.status(201).json({ serverTime: now, session });
});
app.post("/api/admin/sessions/:id/end", requireAuth, requireRole("owner", "staff"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: "Session not found." });
    return;
  }
  if (session.state !== "active" || session.startTime === null) {
    res.status(400).json({ error: "Only an active session can be ended." });
    return;
  }
  const now = Date.now();
  const durationSeconds = Math.max(0, Math.floor((now - session.startTime) / 1e3));
  const finalBill = calculateBillFromSeconds(
    durationSeconds,
    session.hourlyRate,
    session.minimumCharge
  );
  session.state = "ended";
  session.endTime = now;
  session.endedByUserId = req.auth.id;
  session.endedByName = req.auth.displayName;
  session.durationSeconds = durationSeconds;
  session.calculatedBill = finalBill;
  session.finalBill = finalBill;
  const summary = getEffectivePaymentSummary(session);
  Object.assign(session, summary);
  const station = store.stations.find((s) => s.id === session.stationId);
  if (station) {
    station.status = summary.outstandingBalance > 0.01 ? "Payment pending" : "Available";
    station.currentSessionId = summary.outstandingBalance > 0.01 ? session.id : null;
    station.updatedAt = now;
  }
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Session Ended",
    details: `Ended ${session.stationName} (${durationSeconds}s). Final bill \u20B9${finalBill.toFixed(2)}.`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id
  });
  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.json({ serverTime: now, session });
});
app.post("/api/admin/sessions/:id/close-unpaid", requireAuth, requireRole("owner", "staff"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 200) : "";
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: "Session not found." });
    return;
  }
  if (session.state !== "ended") {
    res.status(400).json({ error: "End the active session before closing as unpaid." });
    return;
  }
  const summary = getEffectivePaymentSummary(session);
  if (summary.outstandingBalance <= 0.01) {
    res.status(400).json({ error: "Session is already fully paid." });
    return;
  }
  const now = Date.now();
  session.closedAsUnpaid = true;
  session.closedUnpaidAt = now;
  session.closedUnpaidByName = req.auth.displayName;
  session.closedUnpaidNote = note || "Customer left without paying";
  Object.assign(session, getEffectivePaymentSummary(session));
  const station = store.stations.find((s) => s.id === session.stationId);
  if (station && station.currentSessionId === session.id) {
    station.status = "Available";
    station.currentSessionId = null;
    station.updatedAt = now;
  }
  addOwnerAlert({
    type: "unpaid_close",
    title: `Unpaid bill on ${session.stationName}`,
    message: `${req.auth.displayName} closed ${session.receiptId} as unpaid (\u20B9${session.outstandingBalance.toFixed(2)} due from ${session.customerName}). ${session.closedUnpaidNote}`,
    sessionId: session.id,
    stationName: session.stationName,
    amount: session.outstandingBalance
  });
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Closed as Unpaid",
    details: `Closed ${session.stationName} (${session.receiptId}) with \u20B9${session.outstandingBalance.toFixed(2)} outstanding. Owner notified.`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id
  });
  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  broadcastEvent("alert:owner", { alert: store.ownerAlerts[0] }, "owner");
  res.json({ serverTime: now, session });
});
app.post("/api/admin/sessions/:id/pay-cash", requireAuth, requireRole("owner", "staff"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const schema = z.object({
    amount: z.number().positive().max(2e5),
    note: z.string().max(200).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid cash amount." });
    return;
  }
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: "Session not found." });
    return;
  }
  if (session.state !== "ended") {
    res.status(400).json({ error: "End the session before recording payment." });
    return;
  }
  const summaryBefore = getEffectivePaymentSummary(session);
  if (summaryBefore.outstandingBalance <= 0.01) {
    res.status(409).json({ error: "This session is already fully paid." });
    return;
  }
  const received = round2(parsed.data.amount);
  const applied = round2(Math.min(received, summaryBefore.outstandingBalance));
  const changeDue = round2(Math.max(0, received - summaryBefore.outstandingBalance));
  const now = Date.now();
  const payment = {
    id: genId("PAY"),
    receiptId: session.receiptId,
    sessionId: session.id,
    stationId: session.stationId,
    stationName: session.stationName,
    category: session.category,
    method: "Cash",
    amount: applied,
    status: "Paid",
    collectedByUserId: req.auth.id,
    collectedByName: req.auth.displayName,
    recordedAt: now,
    note: parsed.data.note?.trim() || (changeDue > 0 ? `Tendered \u20B9${received.toFixed(2)}, change \u20B9${changeDue.toFixed(2)}` : void 0)
  };
  store.payments.unshift(payment);
  const newExpected = round2(getExpectedCashBalance() + applied);
  const drawerTx = {
    id: genId("DRW"),
    type: "customer_cash",
    amount: applied,
    expectedBalanceAfter: newExpected,
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    reason: `Cash collected for ${session.stationName} (${session.receiptId})`,
    relatedSessionId: session.id,
    relatedReceiptId: session.receiptId,
    relatedPaymentId: payment.id,
    createdAt: now
  };
  store.drawerTransactions.unshift(drawerTx);
  const summaryAfter = getEffectivePaymentSummary(session);
  Object.assign(session, summaryAfter);
  if (summaryAfter.outstandingBalance <= 0.01) {
    session.closedAsUnpaid = false;
  }
  const station = store.stations.find((s) => s.id === session.stationId);
  if (station && station.currentSessionId === session.id && summaryAfter.outstandingBalance <= 0.01) {
    station.status = "Available";
    station.currentSessionId = null;
    station.updatedAt = now;
  }
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Cash Payment Recorded",
    details: `Collected \u20B9${applied.toFixed(2)} cash for ${session.stationName} (${session.receiptId}). Remaining: \u20B9${summaryAfter.outstandingBalance.toFixed(2)}.`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id
  });
  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  broadcastEvent("drawer:updated", { expectedCashBalance: newExpected }, "owner");
  res.json({ serverTime: now, payment, session, changeDue, drawerTx });
});
app.get("/api/owner/reports", requireAuth, requireRole("owner"), (req, res) => {
  const period = String(req.query.period || "today");
  const now = Date.now();
  const startOfToday = /* @__PURE__ */ new Date();
  startOfToday.setHours(0, 0, 0, 0);
  let fromTs = startOfToday.getTime();
  let toTs = now + 6e4;
  let label = "Today";
  if (period === "week") {
    fromTs = startOfToday.getTime() - 6 * 24 * 60 * 60 * 1e3;
    label = "Last 7 Days";
  } else if (period === "month") {
    fromTs = startOfToday.getTime() - 29 * 24 * 60 * 60 * 1e3;
    label = "Last 30 Days";
  } else if (period === "custom") {
    const fromParam = typeof req.query.from === "string" ? Date.parse(req.query.from) : NaN;
    const toParam = typeof req.query.to === "string" ? Date.parse(req.query.to) : NaN;
    if (!Number.isNaN(fromParam)) fromTs = fromParam;
    if (!Number.isNaN(toParam)) toTs = toParam + 24 * 60 * 60 * 1e3 - 1;
    label = "Custom Range";
  } else if (period === "all") {
    fromTs = 0;
    label = "All Time";
  }
  res.json(buildFinancialReport(fromTs, toTs, label));
});
app.post("/api/owner/drawer/transaction", requireAuth, requireRole("owner"), (req, res) => {
  const schema = z.object({
    type: z.enum(["opening_balance", "owner_add", "expense_withdrawal", "reconciliation"]),
    amount: z.number().min(0).max(1e6),
    reason: z.string().trim().min(2).max(200)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a valid amount and reason." });
    return;
  }
  const now = Date.now();
  const currentExpected = getExpectedCashBalance();
  let tx;
  if (parsed.data.type === "reconciliation") {
    const actualCounted = round2(parsed.data.amount);
    const discrepancy = round2(actualCounted - currentExpected);
    tx = {
      id: genId("DRW"),
      type: "reconciliation",
      amount: 0,
      expectedBalanceAfter: currentExpected,
      actualCounted,
      discrepancy,
      actorUserId: req.auth.id,
      actorName: req.auth.displayName,
      actorRole: req.auth.role,
      reason: parsed.data.reason,
      createdAt: now
    };
    if (Math.abs(discrepancy) > 0.01) {
      addOwnerAlert({
        type: "cash_discrepancy",
        title: `Cash drawer discrepancy: ${discrepancy >= 0 ? "+" : ""}\u20B9${discrepancy.toFixed(2)}`,
        message: `Expected \u20B9${currentExpected.toFixed(2)}, counted \u20B9${actualCounted.toFixed(2)}. Note: ${parsed.data.reason}`,
        amount: discrepancy
      });
    }
  } else {
    const signedAmount = parsed.data.type === "expense_withdrawal" ? -round2(parsed.data.amount) : round2(parsed.data.amount);
    const nextExpected = round2(currentExpected + signedAmount);
    tx = {
      id: genId("DRW"),
      type: parsed.data.type,
      amount: signedAmount,
      expectedBalanceAfter: nextExpected,
      actorUserId: req.auth.id,
      actorName: req.auth.displayName,
      actorRole: req.auth.role,
      reason: parsed.data.reason,
      createdAt: now
    };
  }
  store.drawerTransactions.unshift(tx);
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: `Drawer: ${parsed.data.type.replace("_", " ")}`,
    details: `${parsed.data.reason} (\u20B9${parsed.data.amount.toFixed(2)})`
  });
  saveStore(store);
  res.status(201).json({ drawer: buildDrawerSummary(), transaction: tx });
});
app.post("/api/owner/payments/:id/refund", requireAuth, requireRole("owner"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const schema = z.object({
    reason: z.string().trim().min(2).max(200),
    method: z.enum(["Cash", "UPI"]).default("Cash")
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a refund reason." });
    return;
  }
  const payment = store.payments.find((p) => p.id === id);
  if (!payment) {
    res.status(404).json({ error: "Payment record not found." });
    return;
  }
  if (payment.status === "Refunded") {
    res.status(409).json({ error: "Payment is already refunded." });
    return;
  }
  const now = Date.now();
  payment.status = "Refunded";
  payment.refundedAt = now;
  payment.refundedByUserId = req.auth.id;
  payment.refundedByName = req.auth.displayName;
  payment.refundReason = parsed.data.reason;
  payment.refundMethod = parsed.data.method;
  if (parsed.data.method === "Cash") {
    const newExpected = round2(getExpectedCashBalance() - payment.amount);
    store.drawerTransactions.unshift({
      id: genId("DRW"),
      type: "cash_refund",
      amount: -payment.amount,
      expectedBalanceAfter: newExpected,
      actorUserId: req.auth.id,
      actorName: req.auth.displayName,
      actorRole: req.auth.role,
      reason: `Cash refund for ${payment.receiptId}: ${parsed.data.reason}`,
      relatedSessionId: payment.sessionId,
      relatedReceiptId: payment.receiptId,
      relatedPaymentId: payment.id,
      createdAt: now
    });
  }
  const session = store.sessions.find((s) => s.id === payment.sessionId);
  if (session) {
    Object.assign(session, getEffectivePaymentSummary(session));
    broadcastSessionUpdate(session);
  }
  addOwnerAlert({
    type: "refund",
    title: `Refund approved: \u20B9${payment.amount.toFixed(2)}`,
    message: `${payment.receiptId} refunded via ${parsed.data.method}. Reason: ${parsed.data.reason}`,
    sessionId: payment.sessionId,
    stationName: payment.stationName,
    amount: payment.amount
  });
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Refund Approved",
    details: `Refunded \u20B9${payment.amount.toFixed(2)} (${parsed.data.method}) for ${payment.receiptId}: ${parsed.data.reason}`,
    stationId: payment.stationId,
    stationName: payment.stationName,
    sessionId: payment.sessionId
  });
  saveStore(store);
  res.json({ payment, session, drawer: buildDrawerSummary() });
});
var stationCreateSchema = z.object({
  category: z.enum(["Table", "PS5"]),
  subType: z.enum(["Pool", "Regent", "Royal", "PS5"]),
  number: z.number().int().min(1).max(999),
  name: z.string().trim().min(2).max(60).optional(),
  hourlyRate: z.number().positive().max(1e4).optional(),
  minimumCharge: z.number().min(0).max(1e4).optional(),
  ps5TwoPlayerHourlyRate: z.number().positive().max(1e4).optional(),
  ps5TwoPlayerMinCharge: z.number().min(0).max(1e4).optional(),
  ps5FourPlayerHourlyRate: z.number().positive().max(1e4).optional(),
  ps5FourPlayerMinCharge: z.number().min(0).max(1e4).optional(),
  status: z.enum(["Available", "Out of service"]).optional()
});
app.post("/api/owner/stations", requireAuth, requireRole("owner"), (req, res) => {
  const parsed = stationCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid table/PS5 configuration." });
    return;
  }
  const d = parsed.data;
  const isPs5 = d.category === "PS5";
  const subType = isPs5 ? "PS5" : d.subType === "PS5" ? "Pool" : d.subType;
  const defaultName = isPs5 ? `PS5 Station ${d.number}` : `${subType} Table ${d.number}`;
  const idPrefix = isPs5 ? "PS5" : subType === "Pool" ? "TBL-P" : subType === "Regent" ? "TBL-RG" : "TBL-RY";
  let candidateId = `${idPrefix}${String(d.number).padStart(2, "0")}`;
  if (store.stations.some((s) => s.id === candidateId)) {
    candidateId = `${idPrefix}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  }
  const defaultRates = {
    Pool: { hr: 100, min: 30 },
    Regent: { hr: 150, min: 50 },
    Royal: { hr: 200, min: 75 },
    PS5: { hr: 120, min: 40 }
  };
  const now = Date.now();
  const station = {
    id: candidateId,
    name: d.name || defaultName,
    number: d.number,
    category: d.category,
    subType,
    hourlyRate: round2(d.ps5TwoPlayerHourlyRate ?? d.hourlyRate ?? defaultRates[subType].hr),
    minimumCharge: round2(d.ps5TwoPlayerMinCharge ?? d.minimumCharge ?? defaultRates[subType].min),
    ...isPs5 ? {
      ps5TwoPlayerHourlyRate: round2(d.ps5TwoPlayerHourlyRate ?? 120),
      ps5TwoPlayerMinCharge: round2(d.ps5TwoPlayerMinCharge ?? 40),
      ps5FourPlayerHourlyRate: round2(d.ps5FourPlayerHourlyRate ?? 200),
      ps5FourPlayerMinCharge: round2(d.ps5FourPlayerMinCharge ?? 60)
    } : {},
    qrToken: genQrToken(),
    status: d.status || "Available",
    active: true,
    currentSessionId: null,
    imageKey: isPs5 ? "ps5" : subType === "Pool" ? "pool" : "snooker",
    createdAt: now,
    updatedAt: now
  };
  store.stations.push(station);
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: isPs5 ? "PS5 Station Added" : "Table Added",
    details: `Added ${station.name} (${station.id}) with unique QR code.`,
    stationId: station.id,
    stationName: station.name
  });
  saveStore(store);
  broadcastStationsUpdate();
  res.status(201).json({ station });
});
app.patch("/api/owner/stations/:id", requireAuth, requireRole("owner"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const station = store.stations.find((s) => s.id === id);
  if (!station) {
    res.status(404).json({ error: "Station not found." });
    return;
  }
  const schema = z.object({
    name: z.string().trim().min(2).max(60).optional(),
    number: z.number().int().min(1).max(999).optional(),
    hourlyRate: z.number().positive().max(1e4).optional(),
    minimumCharge: z.number().min(0).max(1e4).optional(),
    ps5TwoPlayerHourlyRate: z.number().positive().max(1e4).optional(),
    ps5TwoPlayerMinCharge: z.number().min(0).max(1e4).optional(),
    ps5FourPlayerHourlyRate: z.number().positive().max(1e4).optional(),
    ps5FourPlayerMinCharge: z.number().min(0).max(1e4).optional(),
    status: z.enum(["Available", "Out of service"]).optional(),
    active: z.boolean().optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid station update values." });
    return;
  }
  const d = parsed.data;
  if (d.active === false && station.currentSessionId) {
    res.status(409).json({ error: "End or settle the current session before deactivating." });
    return;
  }
  if (d.status && station.currentSessionId && station.status !== d.status) {
    res.status(409).json({ error: "Cannot change status while a session is active or pending." });
    return;
  }
  if (d.name !== void 0) station.name = d.name;
  if (d.number !== void 0) station.number = d.number;
  if (d.hourlyRate !== void 0) station.hourlyRate = round2(d.hourlyRate);
  if (d.minimumCharge !== void 0) station.minimumCharge = round2(d.minimumCharge);
  if (station.category === "PS5") {
    if (d.ps5TwoPlayerHourlyRate !== void 0) {
      station.ps5TwoPlayerHourlyRate = round2(d.ps5TwoPlayerHourlyRate);
      station.hourlyRate = station.ps5TwoPlayerHourlyRate;
    }
    if (d.ps5TwoPlayerMinCharge !== void 0) {
      station.ps5TwoPlayerMinCharge = round2(d.ps5TwoPlayerMinCharge);
      station.minimumCharge = station.ps5TwoPlayerMinCharge;
    }
    if (d.ps5FourPlayerHourlyRate !== void 0) {
      station.ps5FourPlayerHourlyRate = round2(d.ps5FourPlayerHourlyRate);
    }
    if (d.ps5FourPlayerMinCharge !== void 0) {
      station.ps5FourPlayerMinCharge = round2(d.ps5FourPlayerMinCharge);
    }
  }
  if (d.status !== void 0) station.status = d.status;
  if (d.active !== void 0) station.active = d.active;
  station.updatedAt = Date.now();
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Station Updated",
    details: `Updated ${station.name} (${station.id}) pricing/status.`,
    stationId: station.id,
    stationName: station.name
  });
  saveStore(store);
  broadcastStationsUpdate();
  res.json({ station });
});
app.post("/api/owner/stations/:id/regenerate-qr", requireAuth, requireRole("owner"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const station = store.stations.find((s) => s.id === id);
  if (!station) {
    res.status(404).json({ error: "Station not found." });
    return;
  }
  station.qrToken = genQrToken();
  station.updatedAt = Date.now();
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "QR Code Regenerated",
    details: `Generated a new secure QR code for ${station.name}.`,
    stationId: station.id,
    stationName: station.name
  });
  saveStore(store);
  res.json({ station });
});
app.post("/api/owner/staff", requireAuth, requireRole("owner"), (req, res) => {
  const schema = z.object({
    username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._@-]+$/),
    displayName: z.string().trim().min(2).max(60),
    password: z.string().min(6).max(128)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide username (3+ chars), name, and password (6+ chars)." });
    return;
  }
  const normalized = parsed.data.username.toLowerCase();
  if (store.users.some((u) => u.username.toLowerCase() === normalized)) {
    res.status(409).json({ error: "Username is already taken." });
    return;
  }
  const { salt, hash } = hashPassword(parsed.data.password);
  const now = Date.now();
  const staff = {
    id: genId("STF"),
    username: normalized,
    displayName: parsed.data.displayName,
    role: "staff",
    passwordSalt: salt,
    passwordHash: hash,
    active: true,
    createdAt: now,
    lastLoginAt: null
  };
  store.users.push(staff);
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Staff Account Created",
    details: `Created staff account for ${staff.displayName} (${staff.username}).`
  });
  saveStore(store);
  res.status(201).json({
    staff: {
      id: staff.id,
      username: staff.username,
      displayName: staff.displayName,
      role: staff.role,
      active: staff.active,
      createdAt: staff.createdAt,
      lastLoginAt: staff.lastLoginAt
    }
  });
});
app.patch("/api/owner/staff/:id", requireAuth, requireRole("owner"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const user = store.users.find((u) => u.id === id && u.role === "staff");
  if (!user) {
    res.status(404).json({ error: "Staff account not found." });
    return;
  }
  const schema = z.object({
    active: z.boolean().optional(),
    displayName: z.string().trim().min(2).max(60).optional(),
    newPassword: z.string().min(6).max(128).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid staff update payload." });
    return;
  }
  if (parsed.data.active !== void 0) user.active = parsed.data.active;
  if (parsed.data.displayName !== void 0) user.displayName = parsed.data.displayName;
  if (parsed.data.newPassword) {
    const { salt, hash } = hashPassword(parsed.data.newPassword);
    user.passwordSalt = salt;
    user.passwordHash = hash;
  }
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: parsed.data.newPassword ? "Staff Password Reset" : "Staff Account Updated",
    details: `Updated ${user.displayName} (${user.username}). Active: ${user.active}.`
  });
  saveStore(store);
  res.json({
    staff: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      active: user.active,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt
    }
  });
});
app.patch("/api/owner/settings", requireAuth, requireRole("owner"), (req, res) => {
  const schema = z.object({
    clubName: z.string().trim().min(2).max(80).optional(),
    upiVpa: z.string().trim().min(3).max(80).optional(),
    address: z.string().trim().max(180).optional(),
    phone: z.string().trim().max(30).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid settings payload." });
    return;
  }
  Object.assign(store.settings, parsed.data);
  logActivity({
    actorUserId: req.auth.id,
    actorName: req.auth.displayName,
    actorRole: req.auth.role,
    action: "Club Settings Updated",
    details: `Updated club profile & UPI settings.`
  });
  saveStore(store);
  res.json({ settings: { ...store.settings, gatewayMode: GATEWAY_MODE } });
});
app.post("/api/owner/alerts/:id/ack", requireAuth, requireRole("owner"), (req, res) => {
  const id = String(req.params.id || "").trim();
  const alert = store.ownerAlerts.find((a) => a.id === id);
  if (alert) {
    alert.acknowledged = true;
    saveStore(store);
  }
  res.json({ ok: true });
});
app.get("/api/owner/reports/export", requireAuth, requireRole("owner"), (req, res) => {
  const period = String(req.query.period || "month");
  const now = Date.now();
  const startOfToday = /* @__PURE__ */ new Date();
  startOfToday.setHours(0, 0, 0, 0);
  let fromTs = 0;
  if (period === "today") fromTs = startOfToday.getTime();
  else if (period === "week") fromTs = startOfToday.getTime() - 6 * 24 * 60 * 60 * 1e3;
  else if (period === "month") fromTs = startOfToday.getTime() - 29 * 24 * 60 * 60 * 1e3;
  const rows = store.sessions.filter((s) => (s.endTime || s.requestedAt) >= fromTs && (s.endTime || s.requestedAt) <= now);
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const header = [
    "Session ID",
    "Receipt ID",
    "Station",
    "Category",
    "Player Mode",
    "Customer",
    "Start Time",
    "End Time",
    "Duration (s)",
    "Hourly Rate",
    "Minimum Charge",
    "Final Bill",
    "Paid",
    "Outstanding",
    "Payment Method",
    "Payment Status",
    "Approved By",
    "Transaction ID"
  ].join(",");
  const lines = rows.map(
    (s) => [
      s.id,
      s.receiptId,
      s.stationName,
      s.category,
      s.playerMode || "",
      s.customerName,
      s.startTime ? new Date(s.startTime).toISOString() : "",
      s.endTime ? new Date(s.endTime).toISOString() : "",
      s.durationSeconds,
      s.hourlyRate.toFixed(2),
      s.minimumCharge.toFixed(2),
      s.finalBill.toFixed(2),
      s.amountPaid.toFixed(2),
      s.outstandingBalance.toFixed(2),
      s.paymentMethod,
      s.paymentStatus,
      s.approvedByName || "",
      s.lastTransactionId || ""
    ].map(esc).join(",")
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="the-royal-break-${period}-report.csv"`);
  res.send([header, ...lines].join("\n"));
});
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API endpoint not found." });
});
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.resolve(distDir, "index.html"));
    });
  }
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`The Royal Break server running on http://localhost:${PORT} (gateway: ${GATEWAY_MODE})`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
