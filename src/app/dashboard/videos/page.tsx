"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search,
  SortDesc,
  SortAsc,
  Plus,
  Loader2,
  Film,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { VideoCard } from "@/components/video-card";
import { VideoModal } from "@/components/video-modal";
import { useVideos, deleteVideo, type Video as VideoType } from "@/hooks/useVideos";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineError } from "@/components/ui/inline-error";
import { primaryActionClass } from "@/components/ui/action-styles";
import { LaunchUpsell } from "@/components/testimonials/create/offer-gate";
import { useUser } from "@/hooks/useUser";

export default function VideosPage() {
  const { videos, isLoading, error, refresh } = useVideos();
  const { user } = useUser();
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [selectedVideo, setSelectedVideo] = useState<VideoType | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Filter and sort videos
  const filteredVideos = useMemo(() => {
    let result = [...videos];

    // Filter by search query
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      result = result.filter(
        (video) =>
          video.businessName.toLowerCase().includes(query) ||
          video.reviewerName.toLowerCase().includes(query)
      );
    }

    // Sort by date
    result.sort((a, b) => {
      const dateA = new Date(a.createdAt).getTime();
      const dateB = new Date(b.createdAt).getTime();
      return sortOrder === "desc" ? dateB - dateA : dateA - dateB;
    });

    return result;
  }, [videos, searchQuery, sortOrder]);

  const handleVideoClick = (video: VideoType) => {
    setSelectedVideo(video);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setTimeout(() => setSelectedVideo(null), 300);
  };

  const handleDeleteVideo = async (id: string) => {
    const success = await deleteVideo(id);
    if (success) {
      refresh();
    }
  };

  // Animation variants
  const containerVariants = {
    hidden: { opacity: 1 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: 0.05,
      },
    },
  } as const;

  const itemVariants = {
    hidden: { opacity: 1, y: 12 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        type: "spring" as const,
        stiffness: 300,
        damping: 24,
      },
    },
  };

  return (
    <div>
      <div>
        {/* Header */}
        <PageHeader
          className="mb-8"
          title="Your videos"
          description={`${videos.length} testimonial${videos.length !== 1 ? "s" : ""} made`}
          action={
            // One gold button per screen: with no videos the empty state below carries it.
            videos.length > 0 ? (
              <Link href="/dashboard/create-fal" className={`${primaryActionClass} min-h-11`}>
                <Plus aria-hidden className="size-4" />
                Make a video
              </Link>
            ) : undefined
          }
        />

        {videos.length > 0 ? <div className="mb-8"><LaunchUpsell user={user} placement="videos" /></div> : null}

        {/* Filters: only once there is something to filter */}
        {videos.length > 0 ? (
        <div className="flex flex-col sm:flex-row gap-4 mb-8">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Search by business or reviewer name..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-11 pl-10"
            />
          </div>
          <Select
            value={sortOrder}
            onValueChange={(value: "desc" | "asc") => setSortOrder(value)}
          >
            <SelectTrigger className="h-11 w-full sm:w-[180px]">
              <SelectValue placeholder="Sort by date" />
            </SelectTrigger>
            <SelectContent className="bg-card border-border">
              <SelectItem
                value="desc"
                className="text-foreground focus:bg-secondary focus:text-foreground"
              >
                <div className="flex items-center gap-2">
                  <SortDesc className="w-4 h-4" />
                  Newest First
                </div>
              </SelectItem>
              <SelectItem
                value="asc"
                className="text-foreground focus:bg-secondary focus:text-foreground"
              >
                <div className="flex items-center gap-2">
                  <SortAsc className="w-4 h-4" />
                  Oldest First
                </div>
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        ) : null}

        {/* Content */}
        <div>
          {isLoading ? (
            // Loading State
            <div className="flex flex-col items-center justify-center py-20">
              <Loader2 aria-hidden className="w-8 h-8 text-[var(--studio-gold)] animate-spin mb-4" />
              <p className="text-muted-foreground">Loading your videos...</p>
            </div>
          ) : error ? (
            // Error State
            <InlineError message="We couldn't load your videos just now." onRetry={() => refresh()} />
          ) : filteredVideos.length === 0 ? (
            // Empty State
            <motion.div
              initial={{ opacity: 1, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex flex-col items-center justify-center py-20"
            >
              {searchQuery ? (
                <>
                  <h3 className="font-display text-2xl font-medium text-foreground mb-2">
                    No videos found
                  </h3>
                  <p className="text-muted-foreground text-center max-w-md mb-6">
                    No videos match your search for &ldquo;{searchQuery}&rdquo;.
                    Try a different search term.
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => setSearchQuery("")}
                    className="border-input text-foreground hover:bg-secondary"
                  >
                    Clear Search
                  </Button>
                </>
              ) : (
                <EmptyState
                  className="w-full border-0 py-0"
                  icon={Film}
                  title="No videos yet."
                  description="Paste a customer review, pick a presenter, and your first testimonial lands here."
                  action={{ label: "Make my first video", href: "/dashboard/create-fal" }}
                />
              )}
            </motion.div>
          ) : (
            // Video Grid
            <motion.div
              variants={containerVariants}
              initial="hidden"
              animate="visible"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6"
            >
              <AnimatePresence>
                {filteredVideos.map((video) => (
                  <motion.div key={video.id} variants={itemVariants} layout>
                    <VideoCard video={video} onClick={handleVideoClick} />
                  </motion.div>
                ))}
              </AnimatePresence>
            </motion.div>
          )}
        </div>

        {/* Video Modal */}
        <VideoModal
          video={selectedVideo}
          open={isModalOpen}
          onClose={handleCloseModal}
          onDelete={handleDeleteVideo}
        />
      </div>
    </div>
  );
}
