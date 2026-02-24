package main

import (
	"http-sd-srv/internal/api"
	"http-sd-srv/internal/database"
	"os"
)

func main() {
	database.InitDB()
	r := api.SetupRouter()
	port := os.Getenv("PORT")
	if port == "" {
		port = "8000"
	}
	r.Run(":" + port)
}
