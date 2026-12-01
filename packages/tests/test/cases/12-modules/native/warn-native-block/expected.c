#include "runtime.h"

void run(void) {
    printf("native block\n");
    tsc_out_str("after\n");
}

int main(void) {
    TSC_INIT();
    run();
    return 0;
}
