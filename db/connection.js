const mongoose = require('mongoose');

const url = `mongodb+srv://chat_app_admin:admin1234@cluster0.qr1u5pc.mongodb.net/?appName=Cluster0`

mongoose.connect(url).then(() => console.log('Connected to DB')).catch(e => console.log('Error',e));