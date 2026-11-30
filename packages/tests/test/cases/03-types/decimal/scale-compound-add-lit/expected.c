#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t x = 15000;
    x = (d32_t)((uint32_t)x + (uint32_t)10000);
    return 0;
}
