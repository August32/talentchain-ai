-- MySQL 8.0 核心业务交易库初始化脚本
CREATE DATABASE IF NOT EXISTS `talent_core`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

GRANT ALL PRIVILEGES ON `talent_core`.* TO 'talent_app'@'%';
FLUSH PRIVILEGES;
