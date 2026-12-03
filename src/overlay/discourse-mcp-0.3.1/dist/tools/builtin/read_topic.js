// Patched copy of @discourse/mcp@0.3.1 dist/tools/builtin/read_topic.js.
// Original: MIT License, Copyright (c) 2025 Discourse (see ../../../LICENSE).
// Loaded in place of the original by the vcg-forum-mcp overlay (src/overlay/).
// Every change is marked "VCG-FIX". Delete this copy once upstream ships equivalent fixes.
import { z } from "zod";
import { defineTool } from "../definition.js";
import { jsonResponse, jsonError, withRateLimit } from "../../util/json_response.js";
import { projectPost } from "./common/post_projection.js";
import { readAnnotations } from "./common/helpers.js";
const schema = z.object({
    topic_id: z.number().int().positive(),
    post_limit: z.number().int().min(1).max(50).optional().describe("Max posts to return (default 5, max 50)"),
    start_post_number: z.number().int().min(1).optional().describe("Start from this post number (1-based)")
});
export const readTopicTool = defineTool({
    name: "discourse_read_topic",
    title: "Read Topic",
    description: "Read topic metadata and posts. Large post limits can require multiple upstream requests. For moderation queues, prefer reviewable list/detail evidence instead of fanning this tool out across flagged topics.",
    schema,
    availability: "always",
    toolsets: ["topics"],
    annotations: readAnnotations(),
    handler: async ({ topic_id, post_limit = 5, start_post_number }, _extra, ctx, _opts) => {
        try {
            const { base, client } = ctx.siteState.ensureSelectedSite();
            const start = start_post_number ?? 1;
            let current = start;
            const fetchedPosts = [];
            let topicData = null;
            // VCG-FIX: last post number of the topic, read from the first page.
            let highest = null;
            const maxBatches = 10;
            const limit = Number.isFinite(ctx.maxReadLength) ? ctx.maxReadLength : 50000;
            for (let i = 0; i < maxBatches && fetchedPosts.length < post_limit; i++) {
                const url = current > 1
                    ? `/t/${topic_id}.json?post_number=${current}&include_raw=true`
                    : `/t/${topic_id}.json?include_raw=true`;
                const data = await withRateLimit(`discourse-api:${base}`, () => client.get(url), 200);
                if (i === 0) {
                    topicData = data;
                    // VCG-FIX: highest_post_number (not posts_count, which excludes deleted posts) bounds the topic.
                    highest = Number.isInteger(data?.highest_post_number) && data.highest_post_number > 0 ? data.highest_post_number : null;
                }
                const stream = Array.isArray(data?.post_stream?.posts) ? data.post_stream.posts : [];
                const sorted = stream.slice().sort((a, b) => (a.post_number || 0) - (b.post_number || 0));
                const filtered = sorted.filter((p) => (p.post_number || 0) >= current);
                for (const p of filtered) {
                    if (fetchedPosts.length >= post_limit)
                        break;
                    fetchedPosts.push({
                        id: p.id,
                        post_number: p.post_number,
                        username: p.username,
                        created_at: p.created_at,
                        raw: (p.raw || p.cooked || p.excerpt || "").toString().slice(0, limit),
                        ...("accepted_answer" in p ? { accepted_answer: p.accepted_answer } : {}),
                        ...("topic_accepted_answer" in p ? { topic_accepted_answer: p.topic_accepted_answer } : {}),
                    });
                }
                if (filtered.length === 0)
                    break;
                current = (filtered[filtered.length - 1]?.post_number || current) + 1;
                // VCG-FIX: nothing left to fetch, so skip the wasted request that would come back empty.
                if (highest !== null && current > highest)
                    break;
            }
            return jsonResponse({
                id: topic_id,
                title: topicData?.title || `Topic ${topic_id}`,
                slug: topicData?.slug || String(topic_id),
                category_id: topicData?.category_id || null,
                tags: Array.isArray(topicData?.tags) ? topicData.tags : [],
                posts_count: topicData?.posts_count || fetchedPosts.length,
                ...(topicData && "has_accepted_answer" in topicData ? { has_accepted_answer: topicData.has_accepted_answer } : {}),
                ...(topicData && "accepted_answers" in topicData ? { accepted_answers: Array.isArray(topicData.accepted_answers) ? topicData.accepted_answers.map((post) => projectPost(post, limit, { includeRaw: true })) : topicData.accepted_answers } : {}),
                posts: fetchedPosts,
                meta: {
                    start_post: start,
                    returned: fetchedPosts.length,
                    // VCG-FIX: posts_count excludes deleted posts, so compare post numbers to highest_post_number when known.
                    has_more: highest !== null
                        ? (fetchedPosts.at(-1)?.post_number ?? start - 1) < highest
                        : (topicData?.posts_count || 0) > (start + fetchedPosts.length - 1),
                },
            });
        }
        catch (e) {
            return jsonError(`Failed to read topic ${topic_id}: ${e?.message || String(e)}`);
        }
    },
});
//# sourceMappingURL=read_topic.js.map