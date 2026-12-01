#include "runtime.h"

typedef struct { String name; bool has_age; int32_t age; } User;
typedef struct { String name; int32_t age; } RequiredUser;

static void RequiredUser_free(RequiredUser *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

int main(void) {
    TSC_INIT();
    RequiredUser u = { .name = STR_LIT("Alice"), .age = 30 };
    tsc_out_i32(u.age);
    tsc_out_ch('\n');
    RequiredUser_free(&u);
    return 0;
}
