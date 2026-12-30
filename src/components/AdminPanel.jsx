"use client";

import { useState, useEffect, useCallback } from "react";
import { Plus, Trash2, Edit2, ShieldAlert, Check, RefreshCw, X, UserPlus, Users, Lock, Mail, User, AlertTriangle, Building2, Target, Key, Globe, Link2, Video, Camera, Share2 } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import ConnectionReport from "./ConnectionReport";
import ReportShares from "./ReportShares";
import { REPORT_BRANCHES, isReportAdmin, reportBranchesOf } from "@/lib/report-access";
import { useAuth } from "@/lib/AuthContext";
import { useEscapeKey } from "@/lib/useEscapeKey";
import { useAccount } from "@/lib/AccountContext";

const COLOR_PRESET_OPTIONS = [
  { id: "indigo", label: "Indigo", dot: "bg-indigo-600" },
  { id: "emerald", label: "Emerald", dot: "bg-emerald-600" },
  { id: "purple", label: "Purple", dot: "bg-purple-600" },
  { id: "rose", label: "Rose", dot: "bg-rose-600" },
  { id: "amber", label: "Amber", dot: "bg-amber-600" },
  { id: "sky", label: "Sky", dot: "bg-sky-600" },
];

export default function AdminPanel({ defaultSection = "users" }) {
  const toast = useToast();
  const { user: me } = useAuth();
  const { accounts: contextAccounts, refreshAccounts } = useAccount();
  const [activeSection, setActiveSection] = useState(defaultSection);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [confirmDeleteEmail, setConfirmDeleteEmail] = useState(null);
  const [confirmDeleteAccountId, setConfirmDeleteAccountId] = useState(null);
  useEscapeKey(Boolean(confirmDeleteEmail || confirmDeleteAccountId), () => {
    setConfirmDeleteEmail(null);
    setConfirmDeleteAccountId(null);
  });

  // User form states
  const [isEditing, setIsEditing] = useState(false);
  const [email, setEmail] = useState("");
  // Protected admins (server-flagged) keep their admin rights and roles.
  const editingProtected = Boolean(users.find((u) => u.email === email.toLowerCase().trim())?.protected);
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [roles, setRoles] = useState({
    sme: false,
    auditor: false,
    analytics_instagram: false,
    analytics_youtube: false,
    linkedin: false,
    podcast: false,
    superadmin: false,
  });
  const [allowedAccounts, setAllowedAccounts] = useState([]);
  const [reportBranches, setReportBranches] = useState([]);
  const [reportBrands, setReportBrands] = useState(REPORT_BRANCHES);
  const [isAdminRole, setIsAdminRole] = useState(false);

  // Dynamic accounts management states
  const [adminAccounts, setAdminAccounts] = useState([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [savingAccount, setSavingAccount] = useState(false);
  const [isEditingAccount, setIsEditingAccount] = useState(false);
  const [accId, setAccId] = useState("");
  const [accName, setAccName] = useState("");
  const [accShortName, setAccShortName] = useState("");
  const [accColor, setAccColor] = useState("indigo");
  const [accUsername, setAccUsername] = useState("");
  const [accYoutube, setAccYoutube] = useState("");
  const [accCcisTargets, setAccCcisTargets] = useState(false);
  const [accMetaAppId, setAccMetaAppId] = useState("");
  const [accMetaAppSecret, setAccMetaAppSecret] = useState("");
  const [accAccessToken, setAccAccessToken] = useState("");
  const [accIgAccountId, setAccIgAccountId] = useState("");
  const [accFbPageId, setAccFbPageId] = useState("");
  const [healthReports, setHealthReports] = useState({}); // accountId → connection check report
  const [healthLoadingId, setHealthLoadingId] = useState(null);

  const runHealthCheck = async (accountId) => {
    setHealthLoadingId(accountId);
    try {
      const res = await fetch(`/api/admin/accounts/health?id=${encodeURIComponent(accountId)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `Connection check failed (${res.status})`);
      setHealthReports((prev) => ({ ...prev, [accountId]: data }));
    } catch (err) {
      toast.error("Connection Check Failed", err.message);
    } finally {
      setHealthLoadingId(null);
    }
  };

  const fetchAccounts = useCallback(async () => {
    setAccountsLoading(true);
    try {
      const res = await fetch("/api/admin/accounts");
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to fetch accounts");
      }
      const data = await res.json();
      setAdminAccounts(data.accounts || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchUsers();
    fetchAccounts();
  }, [fetchAccounts]);

  const fetchUsers = async () => {
    setLoading(true);
    setError("");
    try {
      // Identity comes from the session cookie, not a request header.
      const res = await fetch("/api/admin/users");
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || "Failed to fetch users");
      }
      const data = await res.json();
      setUsers(data.users || []);
      if (Array.isArray(data.reportBrands) && data.reportBrands.length) setReportBrands(data.reportBrands);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleRoleChange = (role) => {
    setRoles(prev => ({
      ...prev,
      [role]: !prev[role]
    }));
  };

  const resetForm = () => {
    setIsEditing(false);
    setEmail("");
    setPassword("");
    setName("");
    setRoles({
      sme: false,
      auditor: false,
      analytics_instagram: false,
      analytics_youtube: false,
      linkedin: false,
      podcast: false,
      superadmin: false,
    });
    setAllowedAccounts([]);
    setReportBranches([]);
    setIsAdminRole(false);
    setError("");
  };

  const startEdit = (editingUser) => {
    setIsEditing(true);
    setEmail(editingUser.email);
    setPassword(""); // blank keeps the current password
    setName(editingUser.name || "");
    const uRoles = Array.isArray(editingUser.roles) ? editingUser.roles : [];
    const superFlag = Boolean(editingUser.isAdmin || uRoles.includes("superadmin") || uRoles.includes("admin"));
    setRoles({
      sme: uRoles.includes("sme") || uRoles.includes("social_media"),
      auditor: uRoles.includes("auditor"),
      analytics_instagram: uRoles.includes("analytics_instagram"),
      analytics_youtube: uRoles.includes("analytics_youtube"),
      linkedin: uRoles.includes("linkedin"),
      podcast: uRoles.includes("podcast"),
      superadmin: superFlag,
    });
    setAllowedAccounts(Array.isArray(editingUser.allowedAccounts) ? editingUser.allowedAccounts : []);
    setReportBranches(reportBranchesOf(editingUser));
    setIsAdminRole(superFlag);
    setError("");
  };

  const toggleAllowedAccount = (id) => {
    setAllowedAccounts((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const resetAccountForm = () => {
    setIsEditingAccount(false);
    setAccId("");
    setAccName("");
    setAccShortName("");
    setAccColor("indigo");
    setAccUsername("");
    setAccYoutube("");
    setAccCcisTargets(false);
    setAccMetaAppId("");
    setAccMetaAppSecret("");
    setAccAccessToken("");
    setAccIgAccountId("");
    setAccFbPageId("");
    setError("");
  };

  const startEditAccount = (acc) => {
    setIsEditingAccount(true);
    setAccId(acc.id);
    setAccName(acc.name || "");
    setAccShortName(acc.shortName || "");
    setAccColor(acc.accentColor || "indigo");
    setAccUsername(acc.defaultUsername || acc.metaStatus?.igUsername || "");
    setAccYoutube(acc.youtubeChannel || "");
    setAccCcisTargets(Boolean(acc.ccisInstagramTargets));
    setAccMetaAppId(acc.metaAppId || "");
    setAccMetaAppSecret("");
    setAccAccessToken("");
    setAccIgAccountId(acc.metaStatus?.igAccountId || "");
    setAccFbPageId(acc.metaStatus?.fbPageId || "");
    setError("");
  };

  const handleSaveAccount = async (e) => {
    e.preventDefault();
    if (!accId.trim() || !accName.trim()) {
      setError("Account ID and Display Name are required.");
      return;
    }

    setError("");
    setSuccess("");
    setSavingAccount(true);

    try {
      const payload = {
        id: accId.trim(),
        name: accName.trim(),
        shortName: accShortName.trim() || accName.trim(),
        accentColor: accColor,
        defaultUsername: accUsername.trim(),
        youtubeChannel: accYoutube.trim(),
        ccisInstagramTargets: accCcisTargets,
      };
      if (accMetaAppId.trim()) payload.metaAppId = accMetaAppId.trim();
      if (accMetaAppSecret.trim()) payload.metaAppSecret = accMetaAppSecret.trim();
      if (accAccessToken.trim()) {
        payload.accessToken = accAccessToken.trim();
        if (accIgAccountId.trim()) payload.igAccountId = accIgAccountId.trim();
        if (accFbPageId.trim()) payload.fbPageId = accFbPageId.trim();
      }

      const res = await fetch("/api/admin/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to save brand account");
      }

      const metaNote = data.meta?.connected
        ? ` Meta connected (@${data.meta.igUsername || "verified"}).`
        : "";
      setSuccess(
        (isEditingAccount ? "Account updated successfully!" : "Brand account added successfully!") +
          metaNote
      );
      resetAccountForm();
      await Promise.all([fetchAccounts(), refreshAccounts()]);
      setTimeout(() => setSuccess(""), 4000);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingAccount(false);
    }
  };

  const handleDeleteAccount = async (deleteId) => {
    setError("");
    setSuccess("");
    try {
      const res = await fetch(`/api/admin/accounts?id=${encodeURIComponent(deleteId)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to delete account");
      }
      setConfirmDeleteAccountId(null);
      toast.success("Account Removed", `Brand account "${deleteId}" was deleted.`);
      await Promise.all([fetchAccounts(), refreshAccounts()]);
    } catch (err) {
      toast.error("Delete Error", err.message || "Failed to delete account.");
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email || (!isEditing && !password)) {
      setError(isEditing ? "Email is required." : "Email and Password are required.");
      return;
    }

    setError("");
    setSuccess("");

    // Build roles array based on checkboxes
    const rolesArray = Object.keys(roles).filter((k) => roles[k]);
    if (roles.sme && !rolesArray.includes("social_media")) {
      rolesArray.push("social_media");
    }
    if (isAdminRole) {
      if (!rolesArray.includes("superadmin")) rolesArray.push("superadmin");
      if (!rolesArray.includes("admin")) rolesArray.push("admin");
    }

    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          password,
          name,
          roles: rolesArray,
          allowedAccounts,
          reportBranches,
          isAdmin: isAdminRole
        })
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || "Failed to save user");
      }

      setSuccess(isEditing ? "User updated successfully!" : "User created successfully!");
      resetForm();
      fetchUsers();

      // Clear success message after 3 seconds
      setTimeout(() => setSuccess(""), 3000);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (deleteEmail) => {
    if (users.find((u) => u.email === deleteEmail)?.protected) {
      toast.error("Action Denied", "Protected administrator accounts can't be deleted.");
      return;
    }

    setError("");
    setSuccess("");

    try {
      const res = await fetch(`/api/admin/users?email=${encodeURIComponent(deleteEmail)}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || "Failed to delete user");
      }

      setConfirmDeleteEmail(null);
      toast.success("User Deleted", `User ${deleteEmail} was removed successfully.`);
      fetchUsers();
    } catch (err) {
      toast.error("Delete Error", err.message || "Failed to delete user.");
    }
  };

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-8">
      {/* Header Section */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-[#0F2942] text-white p-8 rounded-3xl shadow-xl shadow-slate-100">
        <div>
          <h1 className="text-2xl font-black tracking-tight flex items-center gap-2">
            <Users className="w-7 h-7 text-slate-300" />
            Admin Control Center
          </h1>
          <p className="text-xs text-slate-300 font-medium mt-1">
            Manage analytics-only roles, dynamic Meta/YouTube accounts, and upcoming KRA & KPI targets.
          </p>
        </div>
        <button
          onClick={() => {
            if (activeSection === "accounts") fetchAccounts();
            else fetchUsers();
          }}
          className="flex items-center justify-center gap-2 px-5 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold transition-all border border-white/10 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${(loading || accountsLoading) ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-100 p-1.5 rounded-2xl shadow-sm w-fit">
        {[
          { id: "users", label: "Users & Analytics Roles", icon: Users },
          { id: "accounts", label: "Dynamic Accounts & Meta Setup", icon: Building2 },
          ...(isReportAdmin(me) ? [{ id: "reports", label: "Share Reports", icon: Share2 }] : []),
          { id: "kra", label: "KRA & KPI Readiness", icon: Target },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveSection(tab.id);
                setError("");
              }}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                isActive
                  ? "bg-[#0F2942] text-white shadow-sm"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Notification Toast */}
      {success && (
        <div className="p-4 bg-emerald-50 border border-emerald-100 text-emerald-700 rounded-2xl text-sm font-semibold flex items-center gap-2.5 animate-slide-in">
          <Check className="w-5 h-5" />
          <span>{success}</span>
        </div>
      )}

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-100 text-rose-700 rounded-2xl text-sm font-semibold flex items-center gap-2.5 animate-shake">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {activeSection === "users" && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* User Form Card */}
        <div className="bg-white border border-slate-100 rounded-3xl shadow-xl shadow-slate-100 p-6 md:p-8 space-y-6 self-start">
          <div className="border-b border-slate-100 pb-4">
            <h2 className="text-lg font-black text-[#0F2942] tracking-tight flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-slate-400" />
              {isEditing ? "Edit User Access" : "Add New Member"}
            </h2>
            <p className="text-xs text-slate-400 font-semibold mt-1">
              {isEditing ? "Modify permissions or credentials" : "Create login and allocate roles"}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Name Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block">Display Name</label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">
                  <User className="w-4 h-4" />
                </span>
                <input
                  type="text"
                  placeholder="John Doe"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-100 focus:border-[#0F2942]/30 focus:bg-white rounded-xl text-sm font-semibold text-slate-800 placeholder-slate-400 outline-none transition-all"
                />
              </div>
            </div>

            {/* Email Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block">Email Address</label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">
                  <Mail className="w-4 h-4" />
                </span>
                <input
                  type="email"
                  placeholder="john@school.io"
                  disabled={isEditing}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-100 focus:border-[#0F2942]/30 focus:bg-white rounded-xl text-sm font-semibold text-slate-800 placeholder-slate-400 outline-none transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                />
              </div>
            </div>

            {/* Password Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block">Password</label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">
                  <Lock className="w-4 h-4" />
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={isEditing ? "Leave blank to keep current password" : "Set a password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-100 focus:border-[#0F2942]/30 focus:bg-white rounded-xl text-sm font-semibold text-slate-800 placeholder-slate-400 outline-none transition-all"
                />
              </div>
            </div>

            {/* Tool Allocation Checkboxes */}
            <div className="space-y-3 pt-2">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block">Allocate Product Access</label>
              
              <div className="space-y-2">
                {[
                  { id: "sme", label: "SME (Social Media Manager — Full Tool except ID Creation)" },
                  { id: "auditor", label: "Auditor (Analytics Only — IG, YouTube & Targets)" },
                  { id: "analytics_instagram", label: "Instagram Analytics Only" },
                  { id: "analytics_youtube", label: "YouTube Analytics Only" },
                  { id: "linkedin", label: "LinkedIn Growth Tool" },
                  { id: "podcast", label: "AI Podcast Tool" }
                ].map((item) => (
                  <label
                    key={item.id}
                    className="flex items-center gap-3 p-3 bg-slate-50 hover:bg-slate-100/50 border border-slate-100 rounded-xl cursor-pointer select-none transition-all"
                  >
                    <input
                      type="checkbox"
                      checked={roles[item.id]}
                      onChange={() => handleRoleChange(item.id)}
                      disabled={editingProtected}
                      className="w-4.5 h-4.5 text-[#0F2942] bg-slate-100 border-slate-300 rounded focus:ring-[#0F2942] cursor-pointer"
                    />
                    <span className="text-xs font-bold text-slate-700">{item.label}</span>
                  </label>
                ))}

                <label
                  className="flex items-center gap-3 p-3 bg-[#0F2942]/5 border border-[#0F2942]/10 rounded-xl cursor-pointer select-none transition-all"
                >
                  <input
                    type="checkbox"
                    checked={isAdminRole}
                    onChange={() => setIsAdminRole(!isAdminRole)}
                    disabled={editingProtected}
                    className="w-4.5 h-4.5 text-[#0F2942] bg-slate-100 border-slate-300 rounded focus:ring-[#0F2942] cursor-pointer"
                  />
                  <span className="text-xs font-black text-[#0F2942] uppercase tracking-wide">Super Admin (Full Tool + ID Creation + All Targets)</span>
                </label>
              </div>
            </div>

            {/* Brand Account Scoping */}
            <div className="space-y-2 pt-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Allowed Brand Accounts</label>
                {allowedAccounts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAllowedAccounts([])}
                    className="text-[10px] font-bold text-indigo-600 hover:underline cursor-pointer"
                  >
                    Allow all
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {(adminAccounts.length > 0 ? adminAccounts : Object.values(contextAccounts || {})).map((acc) => {
                  const selected = allowedAccounts.includes(acc.id);
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      disabled={editingProtected}
                      onClick={() => toggleAllowedAccount(acc.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        selected
                          ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {acc.name}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-400 font-medium">
                Leave unselected to grant access to all brand accounts.
              </p>
            </div>

            {/* Weekly target report: which branches this person sees */}
            <fieldset className="space-y-2 pt-2">
              <legend className="text-xs font-bold text-slate-500 uppercase tracking-wider">Report access</legend>
              {isReportAdmin({ email }) ? (
                <p className="text-xs text-slate-700 font-medium">Report admin: sees every branch on /report and can make shared links.</p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    {reportBrands.map((b) => (
                      <label
                        key={b.brandKey}
                        className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={reportBranches.includes(b.brandKey)}
                          onChange={() =>
                            setReportBranches((prev) =>
                              prev.includes(b.brandKey) ? prev.filter((k) => k !== b.brandKey) : [...prev, b.brandKey]
                            )
                          }
                          className="size-4 accent-[#0F2942]"
                        />
                        {b.label}
                      </label>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-500 font-medium">
                    The branches this person sees on /report. With none ticked, they can&apos;t open the report.
                  </p>
                </>
              )}
            </fieldset>

            {/* Action Buttons */}
            <div className="flex items-center gap-3 pt-4 border-t border-slate-100">
              <button
                type="submit"
                className="flex-1 py-3 bg-[#0F2942] hover:bg-[#163a5d] text-white rounded-xl text-xs font-black tracking-wide shadow-md shadow-slate-100 transition-all cursor-pointer text-center"
              >
                {isEditing ? "Update Access" : "Add User"}
              </button>
              {isEditing && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer text-center"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </div>

        {/* Users Table Card */}
        <div className="lg:col-span-2 bg-white border border-slate-100 rounded-3xl shadow-xl shadow-slate-100 p-6 md:p-8 space-y-6 overflow-hidden">
          <div>
            <h2 className="text-lg font-black text-[#0F2942] tracking-tight">Active Team Directory</h2>
            <p className="text-xs text-slate-400 font-semibold mt-1">Review active members, access roles, and edit details.</p>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-100">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100">
                  <th className="px-5 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Member</th>
                  <th className="px-5 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Password</th>
                  <th className="px-5 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Permissions</th>
                  <th className="px-5 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {users.length > 0 ? (
                  users.map((u) => (
                    <tr key={u.email} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-5 py-4">
                        <div className="font-bold text-sm text-slate-800">{u.name}</div>
                        <div className="text-xs text-slate-400 font-medium mt-0.5">{u.email}</div>
                      </td>
                      <td className="px-5 py-4">
                        <span className="text-xs font-semibold text-slate-400" aria-label="Password hidden">
                          ••••••••
                        </span>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-wrap gap-1">
                          {(u.isAdmin || u.roles.includes("superadmin")) && (
                            <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase bg-[#0F2942]/15 text-[#0F2942]">
                              Super Admin
                            </span>
                          )}
                          {u.roles
                            .filter((r) => !(r === "admin" || r === "superadmin" || (r === "social_media" && u.roles.includes("sme"))))
                            .map((r) => (
                            <span
                              key={r}
                              className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase ${
                                r === "linkedin"
                                  ? "bg-sky-100 text-sky-700"
                                  : r === "sme" || r === "social_media"
                                  ? "bg-indigo-100 text-indigo-700"
                                  : r === "auditor"
                                  ? "bg-emerald-100 text-emerald-700"
                                  : r === "analytics_instagram"
                                  ? "bg-rose-100 text-rose-700"
                                  : r === "analytics_youtube"
                                  ? "bg-red-100 text-red-700"
                                  : "bg-purple-100 text-purple-700"
                              }`}
                            >
                              {r === "sme" || r === "social_media"
                                ? "SME"
                                : r === "auditor"
                                ? "Auditor"
                                : r === "analytics_instagram"
                                ? "IG Analytics"
                                : r === "analytics_youtube"
                                ? "YT Analytics"
                                : r}
                            </span>
                          ))}
                        </div>
                        {Array.isArray(u.allowedAccounts) && u.allowedAccounts.length > 0 && (
                          <div className="text-[10px] font-semibold text-slate-400 mt-1">
                            Accounts: {u.allowedAccounts.join(", ")}
                          </div>
                        )}
                        <div className="text-[10px] font-semibold text-slate-500 mt-1">
                          Report:{" "}
                          {isReportAdmin(u)
                            ? "every branch (report admin)"
                            : reportBranchesOf(u).map((k) => reportBrands.find((b) => b.brandKey === k)?.label || k).join(", ") || "none"}
                        </div>
                      </td>
                      <td className="px-5 py-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => startEdit(u)}
                            title="Edit Permissions"
                            className="p-2 hover:bg-slate-100 text-slate-500 hover:text-slate-800 rounded-lg transition-all cursor-pointer"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          
                          <button
                            onClick={() => setConfirmDeleteEmail(u.email)}
                            disabled={u.protected}
                            title={u.protected ? "Protected administrator — can't be deleted" : "Delete User"}
                            aria-label={u.protected ? "Protected administrator" : `Delete ${u.email}`}
                            className="p-2 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg transition-all disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="4" className="px-5 py-10 text-center text-xs font-bold text-slate-400">
                      {loading ? "Loading team database..." : "No users found."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      )}

      {activeSection === "accounts" && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Dynamic Account & Meta Setup Form */}
        <div className="bg-white border border-slate-100 rounded-3xl shadow-xl shadow-slate-100 p-6 md:p-8 space-y-5 self-start">
          <div className="border-b border-slate-100 pb-4">
            <h2 className="text-lg font-black text-[#0F2942] tracking-tight flex items-center gap-2">
              <Building2 className="w-5 h-5 text-indigo-500" />
              {isEditingAccount ? "Edit Brand Account" : "Add Dynamic Account"}
            </h2>
            <p className="text-xs text-slate-400 font-semibold mt-1">
              Add a brand account and attach Meta Graph API credentials or YouTube channel directly.
            </p>
          </div>

          <form onSubmit={handleSaveAccount} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Account Slug ID</label>
                <input
                  type="text"
                  placeholder="brand-slug"
                  disabled={isEditingAccount}
                  value={accId}
                  onChange={(e) => setAccId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-bold text-slate-800 outline-none disabled:opacity-60"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Display Name</label>
                <input
                  type="text"
                  placeholder="Acme Academy"
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-bold text-slate-800 outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Short Name</label>
                <input
                  type="text"
                  placeholder="Acme"
                  value={accShortName}
                  onChange={(e) => setAccShortName(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-semibold text-slate-800 outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Instagram Handle</label>
                <input
                  type="text"
                  placeholder="acme.official"
                  value={accUsername}
                  onChange={(e) => setAccUsername(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-semibold text-slate-800 outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">YouTube Channel (@handle or Channel ID)</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-rose-500">
                  <Video className="w-3.5 h-3.5" />
                </span>
                <input
                  type="text"
                  placeholder="@Skilizee or UC..."
                  value={accYoutube}
                  onChange={(e) => setAccYoutube(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-semibold text-slate-800 outline-none"
                />
              </div>
            </div>

            <label className="flex items-start gap-3 p-3 bg-slate-50 border border-slate-100 rounded-xl cursor-pointer select-none">
              <input
                type="checkbox"
                checked={accCcisTargets}
                onChange={(e) => setAccCcisTargets(e.target.checked)}
                className="mt-0.5 w-4.5 h-4.5 shrink-0 text-[#0F2942] bg-slate-100 border-slate-300 rounded focus:ring-[#0F2942] cursor-pointer"
              />
              <span className="space-y-0.5">
                <span className="block text-xs font-bold text-slate-700">Instagram targets same as CCIS</span>
                <span className="block text-[11px] font-medium text-slate-500">For accounts without their own targets in the sheet. Used on the weekly target report.</span>
              </span>
            </label>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Theme Accent Color</label>
              <div className="flex flex-wrap gap-2">
                {COLOR_PRESET_OPTIONS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setAccColor(c.id)}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                      accColor === c.id
                        ? "border-[#0F2942] bg-slate-100 text-[#0F2942]"
                        : "border-slate-100 bg-slate-50 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${c.dot}`} />
                    <span>{c.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div className="flex items-center gap-1.5 text-[11px] font-black text-indigo-700 uppercase tracking-wider">
                <Key className="w-3.5 h-3.5" />
                <span>Direct Meta API Credentials (Optional)</span>
              </div>
              <input
                type="password"
                autoComplete="off"
                placeholder="Meta Long-Lived Access Token (EAA...)"
                value={accAccessToken}
                onChange={(e) => setAccAccessToken(e.target.value)}
                className="w-full px-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-semibold text-slate-800 outline-none"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="IG Business Account ID"
                  value={accIgAccountId}
                  onChange={(e) => setAccIgAccountId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-semibold text-slate-800 outline-none"
                />
                <input
                  type="text"
                  placeholder="FB Page ID (optional)"
                  value={accFbPageId}
                  onChange={(e) => setAccFbPageId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-semibold text-slate-800 outline-none"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <Link2 className="w-3.5 h-3.5" />
                <span>Custom Meta App for OAuth (Optional)</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Meta App ID"
                  value={accMetaAppId}
                  onChange={(e) => setAccMetaAppId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-semibold text-slate-800 outline-none"
                />
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="Meta App Secret"
                  value={accMetaAppSecret}
                  onChange={(e) => setAccMetaAppSecret(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-xs font-semibold text-slate-800 outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={savingAccount}
                className="flex-1 py-3 bg-[#0F2942] hover:bg-[#163a5d] disabled:opacity-60 text-white rounded-xl text-xs font-black tracking-wide transition-all cursor-pointer"
              >
                {savingAccount ? "Validating & Saving..." : isEditingAccount ? "Update Brand Account" : "Save Brand Account"}
              </button>
              {isEditingAccount && (
                <button
                  type="button"
                  onClick={resetAccountForm}
                  className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </div>

        {/* Dynamic Brand Accounts List */}
        <div className="lg:col-span-2 bg-white border border-slate-100 rounded-3xl shadow-xl shadow-slate-100 p-6 md:p-8 space-y-5">
          <div>
            <h2 className="text-lg font-black text-[#0F2942] tracking-tight">Connected Brand Accounts</h2>
            <p className="text-xs text-slate-400 font-semibold mt-1">
              Accounts added here immediately appear in the sidebar switcher and Analytics dashboards.
            </p>
          </div>

          <div className="space-y-3">
            {adminAccounts.map((acc) => (
              <div key={acc.id} className="rounded-2xl border border-slate-100 bg-slate-50/60">
              <div className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-black text-slate-800">{acc.name}</span>
                    <span className="px-2 py-0.5 rounded-md bg-slate-200/70 text-slate-600 text-[10px] font-bold">
                      {acc.id}
                    </span>
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${acc.builtin ? "bg-indigo-50 text-indigo-700" : "bg-emerald-50 text-emerald-700"}`}>
                      {acc.builtin ? "Built-in" : "Dynamic"}
                    </span>
                    {acc.metaStatus?.connected ? (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        Meta Connected {acc.metaStatus.tokenHealth ? `(${acc.metaStatus.tokenHealth})` : ""}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 text-[10px] font-bold">
                        Meta Not Connected
                      </span>
                    )}
                    {acc.metaStatus?.connected && (
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          acc.metaStatus.tokenHealth === "expired"
                            ? "bg-rose-100 text-rose-700"
                            : acc.metaStatus.tokenHealth === "expiring_soon" || acc.metaStatus.expiryUnknown
                              ? "bg-amber-50 text-amber-700"
                              : "bg-slate-200/70 text-slate-600"
                        }`}
                      >
                        {acc.metaStatus.tokenNeverExpires
                          ? "Token never expires"
                          : acc.metaStatus.daysUntilExpiry != null
                            ? acc.metaStatus.daysUntilExpiry < 0
                              ? "Token expired"
                              : `Token expires in ${acc.metaStatus.daysUntilExpiry} days`
                            : "Token expiry unknown"}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 font-medium">
                    <span className="flex items-center gap-1">
                      <Camera className="w-3.5 h-3.5 text-rose-500" />
                      IG: {acc.metaStatus?.igUsername ? `@${acc.metaStatus.igUsername.replace(/^@/, "")}` : acc.defaultUsername ? `@${acc.defaultUsername}` : "—"}
                    </span>
                    <span className="flex items-center gap-1">
                      <Video className="w-3.5 h-3.5 text-red-500" />
                      YT: {acc.youtubeChannel || "Not linked"}
                    </span>
                    {acc.metaStatus?.fbPageName && (
                      <span className="flex items-center gap-1">
                        <Globe className="w-3.5 h-3.5 text-blue-500" />
                        FB: {acc.metaStatus.fbPageName}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 self-end sm:self-center">
                  <button
                    type="button"
                    onClick={() => runHealthCheck(acc.id)}
                    disabled={healthLoadingId === acc.id}
                    className="px-3 py-2 bg-white border border-slate-200 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${healthLoadingId === acc.id ? "animate-spin" : ""}`} />
                    <span>{healthLoadingId === acc.id ? "Checking…" : "Check connection"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditAccount(acc)}
                    className="px-3 py-2 bg-white border border-slate-200 hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Edit / Connect</span>
                  </button>
                  {!acc.builtin && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAccountId(acc.id)}
                      className="p-2 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-xl transition-all cursor-pointer"
                      title="Delete dynamic account"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
              {healthReports[acc.id] && (
                <ConnectionReport
                  report={healthReports[acc.id]}
                  onClose={() =>
                    setHealthReports((prev) => {
                      const next = { ...prev };
                      delete next[acc.id];
                      return next;
                    })
                  }
                />
              )}
              </div>
            ))}
            {!accountsLoading && adminAccounts.length === 0 && (
              <p className="text-xs font-bold text-slate-400 py-8 text-center">No accounts loaded.</p>
            )}
          </div>
        </div>
      </div>
      )}

      {activeSection === "reports" && isReportAdmin(me) && <ReportShares />}

      {activeSection === "kra" && (
      <div className="bg-white border border-slate-100 rounded-3xl shadow-xl shadow-slate-100 p-8 space-y-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <Target className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-black text-[#0F2942] tracking-tight">KRA & KPI Targets Framework</h2>
            <p className="text-xs text-slate-500 font-medium mt-1 max-w-2xl">
              Analytics-only roles (<code className="text-indigo-600 font-bold">analytics_instagram</code>, <code className="text-red-600 font-bold">analytics_youtube</code>) and per-user brand account scoping (<code className="text-slate-700 font-bold">allowedAccounts</code>) are active. User records already support <code className="text-slate-700 font-bold">kraTargets</code> so scorecard benchmarks can be attached without migrating auth.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-5 rounded-2xl bg-slate-50 border border-slate-100">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Analytics-Only Members</p>
            <p className="text-2xl font-black text-slate-800 mt-1">
              {users.filter((u) => !u.isAdmin && !u.roles.includes("social_media") && (u.roles.includes("analytics_instagram") || u.roles.includes("analytics_youtube"))).length}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Restricted from Studio, Composer &amp; Admin routes</p>
          </div>
          <div className="p-5 rounded-2xl bg-slate-50 border border-slate-100">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Meta-Connected Brands</p>
            <p className="text-2xl font-black text-emerald-700 mt-1">
              {adminAccounts.filter((a) => a.metaStatus?.connected).length} / {adminAccounts.length}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Ready for automated IG/FB KPI tracking</p>
          </div>
          <div className="p-5 rounded-2xl bg-slate-50 border border-slate-100">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">YouTube Channels Linked</p>
            <p className="text-2xl font-black text-red-600 mt-1">
              {adminAccounts.filter((a) => Boolean(a.youtubeChannel)).length} / {adminAccounts.length}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Using YouTube Data API v3 channel metrics</p>
          </div>
        </div>
      </div>
      )}

      {/* Delete Brand Account Confirmation Modal */}
      {confirmDeleteAccountId && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-6" onClick={() => setConfirmDeleteAccountId(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-[2rem] max-w-md w-full shadow-2xl p-6 space-y-4 border border-slate-200 dark:border-slate-800 animate-scale-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-black text-slate-900 dark:text-white">Delete Brand Account</h4>
                <p className="text-xs text-slate-500 font-bold mt-0.5">{confirmDeleteAccountId}</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 font-medium leading-relaxed bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
              This removes the dynamic brand account configuration and its stored Meta credentials.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                onClick={() => setConfirmDeleteAccountId(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDeleteAccount(confirmDeleteAccountId)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirm Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Themed Delete User Confirmation Modal */}
      {confirmDeleteEmail && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-6" onClick={() => setConfirmDeleteEmail(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-[2rem] max-w-md w-full shadow-2xl p-6 space-y-4 border border-slate-200 dark:border-slate-800 animate-scale-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-black text-slate-900 dark:text-white">Delete Team Member</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-bold mt-0.5">{confirmDeleteEmail}</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 font-medium leading-relaxed bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-700/80">
              Are you sure you want to delete this user? They will immediately lose access to all modules and tools.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                onClick={() => setConfirmDeleteEmail(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDelete(confirmDeleteEmail)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition-all shadow-sm cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirm Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
