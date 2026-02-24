package api

import (
	"log"
	"os"

	"time"

	"github.com/gin-gonic/gin"
)

// ErrorLogger only logs requests that result in 4XX or 5XX errors
func ErrorLogger() gin.HandlerFunc {
	return func(c *gin.Context) {
		t := time.Now()
		c.Next()
		if c.Writer.Status() >= 400 {
			latency := time.Since(t)
			log.Printf("[ERROR] %d | %v | %s | %s %s",
				c.Writer.Status(),
				latency,
				c.ClientIP(),
				c.Request.Method,
				c.Request.URL.Path,
			)
		}
	}
}

func SetupRouter() *gin.Engine {
	r := gin.New()
	r.Use(ErrorLogger(), gin.Recovery())

	// Check static files before mounting to avoid panic
	staticFiles := []string{
		"./static/index.html",
		"./static/style.css",
		"./static/app.js",
	}
	for _, f := range staticFiles {
		if _, err := os.Stat(f); os.IsNotExist(err) {
			log.Printf("CRITICAL: Static file missing: %s", f)
		} else {
			log.Printf("Verified static file: %s", f)
		}
	}

	// API Endpoints
	api := r.Group("/api")
	{
		api.GET("/jobgroups", ListJobGroups)
		api.GET("/jobs", GetJobs)
		api.POST("/jobs", CreateJob)
		api.PUT("/jobs/:id", UpdateJob)
		api.DELETE("/jobs/:id", DeleteJob)

		api.GET("/jobs/:job_id/groups", GetJobGroups)
		api.POST("/jobs/:job_id/groups", CreateGroup)
		api.PUT("/groups/:id", UpdateGroup)
		api.DELETE("/groups/:id", DeleteGroup)
		// Bulk delete (ungroup) jobs by group name
		api.DELETE("/jobs/groups/:group", DeleteJobGroup)

		api.GET("/sd", GetGlobalSD)               // /api/sd -> Default Group
		api.GET("/sd/:group", GetGroupSD)         // /api/sd/:group -> Specific Group
		api.GET("/sd/:group/:job", GetGroupJobSD) // /api/sd/:group/:job -> Specific Job in Group
	}

	r.GET("/healthz", func(c *gin.Context) {
		c.JSON(200, gin.H{"status": "ok"})
	})

	// Static files - Using StaticFile with verified paths
	r.Static("/static", "./static")
	r.StaticFile("/", "./static/index.html")
	r.StaticFile("/style.css", "./static/style.css")
	r.StaticFile("/app.js", "./static/app.js")

	return r
}
