#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_console_time(STR_LIT("op"));
    tsc_console_time_log(STR_LIT("op"));
    tsc_console_time_end(STR_LIT("op"));
    return 0;
}
