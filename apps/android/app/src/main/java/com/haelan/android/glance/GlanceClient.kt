package com.haelan.android.glance

import com.haelan.android.InstanceClient

object GlanceClient {

    /** One GET, answering the whole [InstanceClient.Reply] so each read can decide for itself. */
    fun interface Transport {
        fun get(
            server: String,
            path: String,
            cookie: String?,
            headers: Map<String, String>,
        ): InstanceClient.Outcome<InstanceClient.Reply>
    }
}
