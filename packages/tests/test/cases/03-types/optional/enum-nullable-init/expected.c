#include "runtime.h"

typedef enum { Color_Red = 0, Color_Green = 1, Color_Blue = 2 } Color;
static const Color Color_values[] = { Color_Red, Color_Green, Color_Blue };
static const char *Color_names[] = { "Red", "Green", "Blue" };
typedef struct { bool has_value; Color value; } opt_Color;

int main(void) {
    TSC_INIT();
    opt_Color c = {false, 0};
    c.has_value ? tsc_out_i32((int32_t)(c.value)) : tsc_out_str("null");
    tsc_out_ch('\n');
    return 0;
}
