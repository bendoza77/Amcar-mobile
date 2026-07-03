const express = require("express");
const { getPlaces, getPlace } = require("../controllers/geocode.controller");

const router = express.Router();

router.get("/", getPlaces);
router.get("/place", getPlace);

module.exports = router;
