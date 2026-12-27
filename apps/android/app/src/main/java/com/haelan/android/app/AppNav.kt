package com.haelan.android.app

import com.haelan.android.pages.PageKey
import org.json.JSONArray
import org.json.JSONObject

/**
 * Where the person is: the open [tab], and what was opened on top of each tab. Each tab keeps its
 * own place, so going to another and back changes nothing.
 *
 * A stack starts with the tab's own page. A tab nobody has opened has no stack yet.
 */
data class AppNav(val tab: AppTab, val stacks: Map<AppTab, List<AppRoute>>) {

    /** The open tab's pages, the one on screen last. */
    val stack: List<AppRoute> get() = stackOf(tab)

    val current: AppRoute get() = stack.last()

    /** Whether the page on screen was opened on top of its tab's own page. */
    val isDeep: Boolean get() = stack.size > 1

    fun stackOf(tab: AppTab): List<AppRoute> = stacks[tab] ?: listOf(AppRoute.Tab(tab))

    /** A tab in the bar. The open tab again goes to its own page, and from there to today. */
    fun press(tab: AppTab): AppNav = when {
        tab != this.tab -> copy(tab = tab)
        isDeep -> with(tab, stack.take(1))
        else -> with(tab, listOf(AppRoute.Tab(tab)))
    }

    /**
     * A tab's own page, at whatever time, replaces what that tab showed: stepping through days
     * leaves no trail to walk back. Anything else goes on top of the page it was opened from.
     */
    fun open(route: AppRoute): AppNav = when (route) {
        is AppRoute.Tab -> with(route.tab, listOf(route))
        is AppRoute.Day -> with(route.tab, listOf(route))
        else -> if (route == current) this else with(tab, stack + route)
    }

    /** Phone sync on top of More, as if it had been opened from there. */
    fun toPhoneSync(): AppNav = with(AppTab.MORE, listOf(AppRoute.Tab(AppTab.MORE), AppRoute.PhoneSync))

    /** Up within the tab, then to the dashboard, then null: out of the app. */
    fun back(): AppNav? = when {
        isDeep -> with(tab, stack.dropLast(1))
        tab != AppTab.DASHBOARD -> copy(tab = AppTab.DASHBOARD)
        else -> null
    }

    private fun with(tab: AppTab, stack: List<AppRoute>) = AppNav(tab, stacks + (tab to stack))

    /** As text, for when Android ends the process and brings it back. */
    fun save(): String {
        val saved = JSONObject()
        for ((tab, stack) in stacks) saved.put(tab.name, JSONArray(stack.map { toJson(it) }))
        return JSONObject().put("tab", tab.name).put("stacks", saved).toString()
    }

    companion object {
        fun start() = AppNav(AppTab.DASHBOARD, emptyMap())

        /** What [save] wrote. Anything else, an older version's text included, starts at the dashboard. */
        fun restore(saved: String?): AppNav = try {
            val json = JSONObject(saved.orEmpty())
            val stacks = json.getJSONObject("stacks")
            AppNav(
                AppTab.valueOf(json.getString("tab")),
                stacks.keys().asSequence().associate { name ->
                    val tab = AppTab.valueOf(name)
                    val routes = stacks.getJSONArray(name)
                    tab to stackFrom(tab, (0 until routes.length()).map { fromJson(routes.getJSONObject(it)) })
                },
            )
        } catch (e: Exception) {
            start()
        }

        private fun stackFrom(tab: AppTab, routes: List<AppRoute>): List<AppRoute> {
            require(ownPageOf(routes.first()) == tab && routes.drop(1).all { ownPageOf(it) == null })
            return routes
        }

        /** The tab whose own page [route] is, or null for a page opened on top of one. */
        private fun ownPageOf(route: AppRoute): AppTab? = when (route) {
            is AppRoute.Tab -> route.tab
            is AppRoute.Day -> route.tab
            else -> null
        }

        /** The routes that carry nothing, by the name they are saved under. */
        private val PLAIN: Map<String, AppRoute> = mapOf(
            "health" to AppRoute.Health,
            "weight" to AppRoute.Weight,
            "bodyAge" to AppRoute.BodyAge,
            "nutrition" to AppRoute.Nutrition,
            "logbook" to AppRoute.Logbook,
            "records" to AppRoute.Records,
            "phoneSync" to AppRoute.PhoneSync,
            "whatToSync" to AppRoute.WhatToSync,
        )

        private fun toJson(route: AppRoute): JSONObject {
            val json = JSONObject()
            return when (route) {
                is AppRoute.Tab -> json.put("page", "tab").put("tab", route.tab.name)
                is AppRoute.Day -> json.put("page", "day").put("tab", route.tab.name).put("span", route.span.name)
                    .put("anchor", route.anchor ?: JSONObject.NULL)
                is AppRoute.HealthDay -> json.put("page", "healthDay").put("date", route.date)
                is AppRoute.Workout -> json.put("page", "workout").put("session", route.sessionId)
                is AppRoute.Chart -> json.put("page", "chart").put("source", route.source.path).put("metric", route.metric)
                    .put("span", route.span.name)
                is AppRoute.Web -> json.put("page", "web").put("path", route.path).put("title", route.title)
                AppRoute.Health, AppRoute.Weight, AppRoute.BodyAge, AppRoute.Nutrition, AppRoute.Logbook,
                AppRoute.Records, AppRoute.PhoneSync, AppRoute.WhatToSync,
                -> json.put("page", PLAIN.entries.first { it.value == route }.key)
            }
        }

        private fun fromJson(json: JSONObject): AppRoute = when (val page = json.getString("page")) {
            "tab" -> AppRoute.Tab(AppTab.valueOf(json.getString("tab")))
            "day" -> AppRoute.Day(
                AppTab.valueOf(json.getString("tab")),
                Span.valueOf(json.getString("span")),
                if (json.isNull("anchor")) null else json.getString("anchor"),
            )
            "healthDay" -> AppRoute.HealthDay(json.getString("date"))
            "workout" -> AppRoute.Workout(json.getString("session"))
            "chart" -> AppRoute.Chart(
                PageKey(json.getString("source")), json.getString("metric"), Span.valueOf(json.getString("span")),
            )
            "web" -> AppRoute.Web(json.getString("path"), json.getString("title"))
            else -> PLAIN.getValue(page)
        }
    }
}

/**
 * How often each tab was started afresh, after [route] was opened from another page. A tab asked for
 * by name opens as it is today, and not where the person last left its website page.
 */
internal fun Map<AppTab, Int>.afterOpening(route: AppRoute): Map<AppTab, Int> = when (route) {
    is AppRoute.Tab -> startedAgain(route.tab)
    is AppRoute.Day -> startedAgain(route.tab)
    else -> this
}

internal fun Map<AppTab, Int>.startedAgain(tab: AppTab): Map<AppTab, Int> = this + (tab to (this[tab] ?: 0) + 1)
