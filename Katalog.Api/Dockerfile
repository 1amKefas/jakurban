# Stage 1: Build aplikasi ASP.NET Core
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY ["Katalog.Api.csproj", "./"]
RUN dotnet restore "Katalog.Api.csproj"
COPY . .
RUN dotnet publish "Katalog.Api.csproj" -c Release -o /app/publish /p:UseAppHost=false

# Stage 2: Runtime Image ringan & non-root
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgssapi-krb5-2 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build /app/publish .

USER $APP_UID
EXPOSE 8080

ENTRYPOINT ["sh", "-c", "ASPNETCORE_URLS=http://+:${PORT:-8080} exec dotnet Katalog.Api.dll"]