#include "runtime.h"

typedef uint8_t Small;
typedef int16_t Signed;

int main(void) {
    TSC_INIT();
    const Small a = 255;
    const Signed b = -5;
    return 0;
}
