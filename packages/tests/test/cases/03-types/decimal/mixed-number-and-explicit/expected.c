#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t a = 15000;
    d32_t b = 25000;
    d32_t c = (d32_t)((uint32_t)a + (uint32_t)b);
    return 0;
}
