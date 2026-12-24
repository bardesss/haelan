package com.haelan.android

import androidx.health.connect.client.records.MealType
import androidx.health.connect.client.records.NutritionRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Energy
import androidx.health.connect.client.units.Mass
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant
import java.time.ZoneOffset

/** A food crosses in the shape Google's own nutrition log has, which is what the instance reads. */
class NutritionPointsTest {

    private val start = Instant.parse("2026-08-18T21:50:00Z")
    private val end = Instant.parse("2026-08-18T22:10:00Z")
    private val offset = ZoneOffset.ofHours(2)

    private fun metadata(id: String = "hc-1") = Metadata.unknownRecordingMethodWithId(id)

    private fun point(record: NutritionRecord): JSONObject = SyncEngine.toNutritionPoints(listOf(record)).single()

    private fun JSONObject.fieldNames(): Set<String> = keys().asSequence().toSet()

    /** Nutrient to grams, read as the numbers they are on the wire. */
    private fun nutrientsOf(payload: JSONObject): Map<String, Double> {
        val listed = payload.getJSONArray("nutrients")
        return (0 until listed.length()).map { listed.getJSONObject(it) }.associate {
            assertEquals(setOf("nutrient", "quantity"), it.fieldNames())
            it.getString("nutrient") to (it.getJSONObject("quantity").get("grams") as Number).toDouble()
        }
    }

    @Test
    fun `a full record sends every field, each under its own name`() {
        val record = NutritionRecord(
            startTime = start,
            startZoneOffset = offset,
            endTime = end,
            endZoneOffset = offset,
            metadata = metadata(),
            name = "Lentil soup",
            mealType = MealType.MEAL_TYPE_DINNER,
            energy = Energy.kilocalories(420.5),
            energyFromFat = Energy.kilocalories(99.0),
            totalFat = Mass.grams(12.5),
            totalCarbohydrate = Mass.grams(55.25),
            biotin = Mass.grams(1.0),
            caffeine = Mass.grams(2.0),
            calcium = Mass.grams(3.0),
            chloride = Mass.grams(4.0),
            cholesterol = Mass.grams(5.0),
            chromium = Mass.grams(6.0),
            copper = Mass.grams(7.0),
            dietaryFiber = Mass.grams(8.0),
            folate = Mass.grams(9.0),
            folicAcid = Mass.grams(10.0),
            iodine = Mass.grams(11.0),
            iron = Mass.grams(12.0),
            magnesium = Mass.grams(13.0),
            manganese = Mass.grams(14.0),
            molybdenum = Mass.grams(15.0),
            monounsaturatedFat = Mass.grams(16.0),
            niacin = Mass.grams(17.0),
            pantothenicAcid = Mass.grams(18.0),
            phosphorus = Mass.grams(19.0),
            polyunsaturatedFat = Mass.grams(20.0),
            potassium = Mass.grams(21.0),
            protein = Mass.grams(22.0),
            riboflavin = Mass.grams(23.0),
            saturatedFat = Mass.grams(24.0),
            selenium = Mass.grams(25.0),
            sodium = Mass.grams(26.0),
            sugar = Mass.grams(27.0),
            thiamin = Mass.grams(28.0),
            transFat = Mass.grams(29.0),
            unsaturatedFat = Mass.grams(30.0),
            vitaminA = Mass.grams(31.0),
            vitaminB12 = Mass.grams(32.0),
            vitaminB6 = Mass.grams(33.0),
            vitaminC = Mass.grams(34.0),
            vitaminD = Mass.grams(35.0),
            vitaminE = Mass.grams(36.0),
            vitaminK = Mass.grams(37.0),
            zinc = Mass.grams(38.0),
        )

        val point = point(record)

        assertEquals(setOf("name", "nutritionLog"), point.fieldNames())
        assertEquals("hc-1", point.getString("name"))
        val payload = point.getJSONObject("nutritionLog")
        assertEquals(
            "the energy from fat has no place in the shape and is not sent",
            setOf("interval", "foodDisplayName", "mealType", "energy", "totalFat", "totalCarbohydrate", "nutrients"),
            payload.fieldNames(),
        )
        val interval = payload.getJSONObject("interval")
        assertEquals("2026-08-18T23:50+02:00", interval.getString("startTime"))
        assertEquals("7200s", interval.getString("startUtcOffset"))
        assertEquals("2026-08-19T00:10+02:00", interval.getString("endTime"))
        assertEquals("7200s", interval.getString("endUtcOffset"))
        assertEquals("Lentil soup", payload.getString("foodDisplayName"))
        assertEquals("DINNER", payload.getString("mealType"))
        assertEquals(420.5, payload.getJSONObject("energy").getDouble("kcal"), 1e-9)
        assertEquals(12.5, payload.getJSONObject("totalFat").getDouble("grams"), 1e-9)
        assertEquals(55.25, payload.getJSONObject("totalCarbohydrate").getDouble("grams"), 1e-9)
        assertEquals(
            mapOf(
                "BIOTIN" to 1.0,
                "CAFFEINE" to 2.0,
                "CALCIUM" to 3.0,
                "CHLORIDE" to 4.0,
                "CHOLESTEROL" to 5.0,
                "CHROMIUM" to 6.0,
                "COPPER" to 7.0,
                "DIETARY_FIBER" to 8.0,
                "FOLATE" to 9.0,
                "FOLIC_ACID" to 10.0,
                "IODINE" to 11.0,
                "IRON" to 12.0,
                "MAGNESIUM" to 13.0,
                "MANGANESE" to 14.0,
                "MOLYBDENUM" to 15.0,
                "MONOUNSATURATED_FAT" to 16.0,
                "NIACIN" to 17.0,
                "PANTOTHENIC_ACID" to 18.0,
                "PHOSPHORUS" to 19.0,
                "POLYUNSATURATED_FAT" to 20.0,
                "POTASSIUM" to 21.0,
                "PROTEIN" to 22.0,
                "RIBOFLAVIN" to 23.0,
                "SATURATED_FAT" to 24.0,
                "SELENIUM" to 25.0,
                "SODIUM" to 26.0,
                "SUGAR" to 27.0,
                "THIAMIN" to 28.0,
                "TRANS_FAT" to 29.0,
                "UNSATURATED_FAT" to 30.0,
                "VITAMIN_A" to 31.0,
                "VITAMIN_B12" to 32.0,
                "VITAMIN_B6" to 33.0,
                "VITAMIN_C" to 34.0,
                "VITAMIN_D" to 35.0,
                "VITAMIN_E" to 36.0,
                "VITAMIN_K" to 37.0,
                "ZINC" to 38.0,
            ),
            nutrientsOf(payload),
        )
        assertEquals(start, SyncEngine.startOf(record))
    }

    @Test
    fun `an empty record sends its id and interval and nothing it does not hold`() {
        val point = point(NutritionRecord(start, offset, end, offset, metadata()))
        assertEquals("hc-1", point.getString("name"))
        assertEquals(setOf("interval"), point.getJSONObject("nutritionLog").fieldNames())
    }

    /** The instance reads a field that is not there as missing, so black coffee has to say its 0. */
    @Test
    fun `a zero the record holds is sent as zero`() {
        val payload = point(
            NutritionRecord(
                start, offset, end, offset, metadata(),
                energy = Energy.kilocalories(0.0),
                totalFat = Mass.grams(0.0),
                totalCarbohydrate = Mass.grams(0.0),
                protein = Mass.grams(0.0),
            ),
        ).getJSONObject("nutritionLog")
        assertEquals(0.0, payload.getJSONObject("energy").getDouble("kcal"), 0.0)
        assertEquals(0.0, payload.getJSONObject("totalFat").getDouble("grams"), 0.0)
        assertEquals(0.0, payload.getJSONObject("totalCarbohydrate").getDouble("grams"), 0.0)
        assertEquals(mapOf("PROTEIN" to 0.0), nutrientsOf(payload))
    }

    @Test
    fun `each meal keeps its name, and an unknown one is left out`() {
        val sent = listOf(
            MealType.MEAL_TYPE_BREAKFAST, MealType.MEAL_TYPE_LUNCH, MealType.MEAL_TYPE_DINNER,
            MealType.MEAL_TYPE_SNACK, MealType.MEAL_TYPE_UNKNOWN,
        ).map { meal ->
            val payload = point(NutritionRecord(start, offset, end, offset, metadata(), mealType = meal)).getJSONObject("nutritionLog")
            if (payload.has("mealType")) payload.getString("mealType") else null
        }
        assertEquals(listOf("BREAKFAST", "LUNCH", "DINNER", "SNACK", null), sent)
    }

    @Test
    fun `four foods at the same second stay four`() {
        val ids = (1..4).map { "hc-$it" }
        val points = SyncEngine.toNutritionPoints(ids.map { NutritionRecord(start, offset, end, offset, metadata(it)) })
        assertEquals(ids, points.map { it.getString("name") })
    }
}
