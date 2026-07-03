const express = require("express");
const { getPlaces } = require("../controllers/geocode.controller");

const router = express.Router();

router.get("/", getPlaces);

module.exports = router;
