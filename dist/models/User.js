"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.User = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const UserSchema = new mongoose_1.Schema({
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, index: true },
    password: { type: String, required: true },
    role: { type: String, enum: ['admin', 'user'], default: 'user' },
    avatar: { type: String, default: '' },
    gender: {
        type: String,
        enum: ['male', 'female', 'other', 'prefer_not_to_say', ''],
        default: '',
    },
    phone: { type: String, trim: true, default: '' },
    dateOfBirth: { type: String, trim: true, default: '' },
    occupation: {
        type: String,
        enum: ['salaried', 'freelancer', 'business', 'student', 'other', ''],
        default: '',
    },
    monthlyIncome: { type: Number, min: 0, default: null },
    city: { type: String, trim: true, default: '' },
    profileCompleted: { type: Boolean, default: false },
    pushTokens: [
        {
            token: { type: String, required: true, trim: true },
            platform: { type: String, trim: true, default: 'android' },
            deviceName: { type: String, trim: true, default: '' },
            updatedAt: { type: Date, default: Date.now },
        },
    ],
}, { timestamps: true });
// Password hashing hook (Promise-based)
UserSchema.pre('save', async function () {
    if (!this.isModified('password'))
        return;
    const salt = await bcryptjs_1.default.genSalt(10);
    this.password = await bcryptjs_1.default.hash(this.password, salt);
});
// Password verification helper method
UserSchema.methods.comparePassword = async function (enteredPassword) {
    const user = this;
    return bcryptjs_1.default.compare(enteredPassword, user.password);
};
exports.User = mongoose_1.default.model('User', UserSchema);
exports.default = exports.User;
