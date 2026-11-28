
const mongoose = require('mongoose');

const connectDB = async () => {
    try {
        // Prevent automatic index creation in production.
        // Test setup manages indexes explicitly with syncIndexes().
        if (process.env.NODE_ENV === 'production') {
            mongoose.set('autoIndex', false);
        }

        await mongoose.connect(process.env.MONGODB_URI, {
            autoIndex: process.env.NODE_ENV !== 'production'
        });

        console.log('MongoDB Connected...');
        console.log(
            'Automatic index creation:',
            process.env.NODE_ENV === 'production' ? 'disabled' : 'enabled'
        );

    } catch (error) {
        console.log('Connection Failed:', error.message);
        process.exit(1);
    }
};

module.exports = connectDB;
