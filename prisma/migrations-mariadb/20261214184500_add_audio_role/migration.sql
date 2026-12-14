-- AlterTable
ALTER TABLE `UserRole` DROP PRIMARY KEY,
    MODIFY `role` ENUM('USER', 'COOKING', 'ADMIN', 'FEUT', 'AUDIO') NOT NULL,
    ADD PRIMARY KEY (`userId`, `role`);
