#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 0;
    do {
        tsc_out_str("ran\n");
        x++;
    } while (false);
    return 0;
}
