#include "runtime.h"

typedef struct { void (*speak)(void *self); } Animal_vtable;
typedef struct { void *self; const Animal_vtable *vtable; } Animal;

typedef struct { int _dummy; } Dog;
typedef struct { int _dummy; } Cat;

static void Dog_speak(const Dog *self) {
    (void)self;
    tsc_out_str("woof\n");
}

static void Cat_speak(const Cat *self) {
    (void)self;
    tsc_out_str("meow\n");
}

static const Animal_vtable _Dog_Animal_vtable = {
    .speak = (void (*)(void *))Dog_speak,
};

static const Animal_vtable _Cat_Animal_vtable = {
    .speak = (void (*)(void *))Cat_speak,
};

int main(void) {
    TSC_INIT();
    Dog _dog_0 = {0};
    Animal a = { .self = &_dog_0, .vtable = &_Dog_Animal_vtable };
    if (a.vtable == &_Cat_Animal_vtable) {
        tsc_out_str("cat\n");
    } else {
        tsc_out_str("not cat\n");
    }
    return 0;
}
