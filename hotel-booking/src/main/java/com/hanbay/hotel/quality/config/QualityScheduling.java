package com.hanbay.hotel.quality.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

@Configuration(proxyBeanMethods = false)
public class QualityScheduling {
    @Bean(defaultCandidate = false)
    ThreadPoolTaskScheduler qualityTaskScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(3);
        scheduler.setThreadNamePrefix("quality-");
        return scheduler;
    }
}
