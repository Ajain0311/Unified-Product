FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
WORKDIR /src

# Copy project files
COPY ["backend/SuperApp.API/SuperApp.API.csproj", "backend/SuperApp.API/"]
RUN dotnet restore "backend/SuperApp.API/SuperApp.API.csproj"

# Copy full source and publish
COPY backend/SuperApp.API/ backend/SuperApp.API/
WORKDIR "/src/backend/SuperApp.API"
RUN dotnet publish "SuperApp.API.csproj" -c Release -o /app/publish /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
WORKDIR /app
EXPOSE 8080
ENV ASPNETCORE_URLS=http://+:8080
ENV ASPNETCORE_ENVIRONMENT=Production

# The .NET runtime image includes the unprivileged app user.
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=app:app /app/publish .
RUN mkdir -p /app/wwwroot/uploads && chown app:app /app/wwwroot/uploads
USER app
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 CMD curl --fail --silent http://127.0.0.1:8080/health || exit 1
ENTRYPOINT ["dotnet", "SuperApp.API.dll"]
