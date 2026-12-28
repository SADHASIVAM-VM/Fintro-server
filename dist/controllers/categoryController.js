"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteCategory = exports.updateCategory = exports.createCategory = exports.getCategories = void 0;
const Category_1 = require("../models/Category");
const defaultCategories_1 = require("../config/defaultCategories");
function escapeRegex(input) {
    return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function isOtherCategory(name) {
    return /^others?$/i.test(name.trim());
}
// GET CATEGORIES (System defaults + current user's private categories, with Others always last)
const getCategories = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    try {
        await (0, defaultCategories_1.ensureDefaultCategories)();
        const activeOnly = String(req.query.activeOnly || '').toLowerCase() === 'true';
        const baseFilter = {
            $or: [{ isDefault: true }, { createdBy: req.user.id }],
        };
        if (activeOnly) {
            baseFilter.isActive = { $ne: false };
        }
        const categories = await Category_1.Category.find(baseFilter).lean();
        categories.sort((a, b) => {
            const aOther = isOtherCategory(a.name || '') ? 1 : 0;
            const bOther = isOtherCategory(b.name || '') ? 1 : 0;
            if (aOther !== bOther)
                return aOther - bOther;
            if (Boolean(a.isDefault) !== Boolean(b.isDefault)) {
                return a.isDefault ? -1 : 1;
            }
            return String(a.name || '').localeCompare(String(b.name || ''));
        });
        res.status(200).json(categories);
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error loading categories' });
    }
};
exports.getCategories = getCategories;
// CREATE CATEGORY (Private to the creating user)
const createCategory = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    const rawName = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const color = typeof req.body.color === 'string' && req.body.color.trim() ? req.body.color.trim() : '#22C55E';
    const icon = typeof req.body.icon === 'string' && req.body.icon.trim() ? req.body.icon.trim() : 'pricetag-outline';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : undefined;
    if (!rawName) {
        res.status(400).json({ message: 'Category name is required' });
        return;
    }
    try {
        await (0, defaultCategories_1.ensureDefaultCategories)();
        const existing = await Category_1.Category.findOne({
            name: { $regex: `^${escapeRegex(rawName)}$`, $options: 'i' },
            $or: [{ isDefault: true }, { createdBy: req.user.id }],
        });
        if (existing) {
            res.status(400).json({ message: 'Category already exists' });
            return;
        }
        const category = new Category_1.Category({
            name: rawName,
            color,
            icon,
            description,
            isDefault: false,
            isActive: true,
            createdBy: req.user.id,
        });
        await category.save();
        res.status(201).json(category);
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error creating category' });
    }
};
exports.createCategory = createCategory;
// UPDATE CATEGORY (Owner only; defaults are read-only)
const updateCategory = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    const { id } = req.params;
    const { name, color, icon, description, isActive } = req.body;
    try {
        const category = await Category_1.Category.findById(id);
        if (!category) {
            res.status(404).json({ message: 'Category not found' });
            return;
        }
        if (category.isDefault || !category.createdBy) {
            res.status(403).json({ message: 'Default system categories cannot be modified' });
            return;
        }
        if (category.createdBy.toString() !== req.user.id) {
            res.status(403).json({ message: 'Forbidden. You can only edit your own categories.' });
            return;
        }
        if (typeof name === 'string' && name.trim()) {
            const trimmedName = name.trim();
            const duplicate = await Category_1.Category.findOne({
                _id: { $ne: id },
                name: { $regex: `^${escapeRegex(trimmedName)}$`, $options: 'i' },
                $or: [{ isDefault: true }, { createdBy: req.user.id }],
            });
            if (duplicate) {
                res.status(400).json({ message: 'Category with this name already exists' });
                return;
            }
            category.name = trimmedName;
        }
        if (typeof color === 'string' && color.trim())
            category.color = color.trim();
        if (typeof icon === 'string' && icon.trim())
            category.icon = icon.trim();
        if (typeof description === 'string')
            category.description = description.trim();
        if (typeof isActive === 'boolean')
            category.isActive = isActive;
        await category.save();
        res.status(200).json(category);
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error updating category' });
    }
};
exports.updateCategory = updateCategory;
// DELETE CATEGORY (Owner only; defaults cannot be deleted)
const deleteCategory = async (req, res) => {
    if (!req.user) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
    }
    const { id } = req.params;
    try {
        const category = await Category_1.Category.findById(id);
        if (!category) {
            res.status(404).json({ message: 'Category not found' });
            return;
        }
        if (category.isDefault || !category.createdBy) {
            res.status(400).json({ message: 'Cannot delete default system categories' });
            return;
        }
        if (category.createdBy.toString() !== req.user.id) {
            res.status(403).json({ message: 'Forbidden. You can only delete your own categories.' });
            return;
        }
        await Category_1.Category.findByIdAndDelete(id);
        res.status(200).json({ success: true, id });
    }
    catch (error) {
        res.status(500).json({ message: error.message || 'Error deleting category' });
    }
};
exports.deleteCategory = deleteCategory;
