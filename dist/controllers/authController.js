"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateProfile = exports.getProfile = exports.refresh = exports.login = exports.register = void 0;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const User_1 = require("../models/User");
const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'super_secret_access_key_123_abc_xyz';
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'super_secret_refresh_key_123_abc_xyz';
const VALID_GENDERS = new Set(['male', 'female', 'other', 'prefer_not_to_say']);
const VALID_OCCUPATIONS = new Set(['salaried', 'freelancer', 'business', 'student', 'other']);
const generateTokens = (id, role) => {
    const token = jsonwebtoken_1.default.sign({ id, role }, ACCESS_SECRET, { expiresIn: '15m' });
    const refreshToken = jsonwebtoken_1.default.sign({ id }, REFRESH_SECRET, { expiresIn: '7d' });
    return { token, refreshToken };
};
const serializeUser = (user) => ({
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    avatar: user.avatar,
    gender: user.gender || '',
    phone: user.phone || '',
    dateOfBirth: user.dateOfBirth || '',
    occupation: user.occupation || '',
    monthlyIncome: user.monthlyIncome ?? null,
    city: user.city || '',
    profileCompleted: Boolean(user.profileCompleted || (user.gender && user.phone && user.dateOfBirth)),
});
// SIGN UP
const register = async (req, res) => {
    const { name, email, password } = req.body;
    try {
        const existing = await User_1.User.findOne({ email });
        if (existing) {
            res.status(400).json({ message: 'Email already registered' });
            return;
        }
        const avatar = `https://api.dicebear.com/7.x/adventurer/png?seed=${encodeURIComponent(name)}`;
        const user = new User_1.User({ name, email, password, avatar });
        await user.save();
        const { token, refreshToken } = generateTokens(user.id, user.role);
        res.status(201).json({
            user: serializeUser(user),
            token,
            refreshToken,
        });
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error creating user account' });
    }
};
exports.register = register;
// SIGN IN
const login = async (req, res) => {
    const { email, password } = req.body;
    try {
        const user = await User_1.User.findOne({ email });
        if (!user) {
            res.status(400).json({ message: 'Invalid credentials. User does not exist.' });
            return;
        }
        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
            res.status(400).json({ message: 'Invalid email or password' });
            return;
        }
        const { token, refreshToken } = generateTokens(user.id, user.role);
        res.status(200).json({
            user: serializeUser(user),
            token,
            refreshToken,
        });
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error signing in user' });
    }
};
exports.login = login;
// REFRESH TOKEN
const refresh = async (req, res) => {
    const { refreshToken } = req.body;
    if (!refreshToken) {
        res.status(400).json({ message: 'Refresh token is required' });
        return;
    }
    try {
        const decoded = jsonwebtoken_1.default.verify(refreshToken, REFRESH_SECRET);
        const user = await User_1.User.findById(decoded.id);
        if (!user) {
            res.status(401).json({ message: 'User session has expired' });
            return;
        }
        const tokens = generateTokens(user.id, user.role);
        res.status(200).json({
            user: serializeUser(user),
            token: tokens.token,
            refreshToken: tokens.refreshToken,
        });
    }
    catch (error) {
        res.status(401).json({ message: 'Invalid or expired refresh token' });
    }
};
exports.refresh = refresh;
// GET PROFILE
const getProfile = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    try {
        const user = await User_1.User.findById(req.user.id).select('-password');
        if (!user) {
            res.status(404).json({ message: 'User not found' });
            return;
        }
        res.status(200).json(serializeUser(user));
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error getting profile' });
    }
};
exports.getProfile = getProfile;
// UPDATE PROFILE
const updateProfile = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    const rawName = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const rawGender = typeof req.body.gender === 'string' ? req.body.gender.trim() : '';
    const rawPhone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
    const rawDob = typeof req.body.dateOfBirth === 'string' ? req.body.dateOfBirth.trim() : '';
    const rawOccupation = typeof req.body.occupation === 'string' ? req.body.occupation.trim() : '';
    const rawCity = typeof req.body.city === 'string' ? req.body.city.trim() : '';
    const rawAvatar = typeof req.body.avatar === 'string' ? req.body.avatar.trim() : undefined;
    const rawMonthlyIncome = req.body.monthlyIncome;
    if (!rawName) {
        res.status(400).json({ message: 'Full name is required' });
        return;
    }
    if (!VALID_GENDERS.has(rawGender)) {
        res.status(400).json({ message: 'Please select a valid gender' });
        return;
    }
    const phoneDigits = rawPhone.replace(/\D/g, '');
    if (!rawPhone || phoneDigits.length < 7 || phoneDigits.length > 15) {
        res.status(400).json({ message: 'Please enter a valid phone number' });
        return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDob)) {
        res.status(400).json({ message: 'Date of birth must be in YYYY-MM-DD format' });
        return;
    }
    if (rawOccupation && !VALID_OCCUPATIONS.has(rawOccupation)) {
        res.status(400).json({ message: 'Invalid occupation value' });
        return;
    }
    let parsedIncome = null;
    if (rawMonthlyIncome !== undefined && rawMonthlyIncome !== null && rawMonthlyIncome !== '') {
        const num = Number(rawMonthlyIncome);
        if (!Number.isFinite(num) || num < 0) {
            res.status(400).json({ message: 'Monthly income must be a valid non-negative number' });
            return;
        }
        parsedIncome = num;
    }
    try {
        const user = await User_1.User.findById(req.user.id);
        if (!user) {
            res.status(404).json({ message: 'User not found' });
            return;
        }
        user.name = rawName;
        user.gender = rawGender;
        user.phone = rawPhone;
        user.dateOfBirth = rawDob;
        user.occupation = rawOccupation;
        user.monthlyIncome = parsedIncome;
        user.city = rawCity;
        user.profileCompleted = true;
        if (rawAvatar !== undefined) {
            if (rawAvatar.length > 500) {
                res.status(400).json({ message: 'Avatar URL is too long' });
                return;
            }
            user.avatar = rawAvatar;
        }
        await user.save();
        res.status(200).json(serializeUser(user));
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error updating profile' });
    }
};
exports.updateProfile = updateProfile;
